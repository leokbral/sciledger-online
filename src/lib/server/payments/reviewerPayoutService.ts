import type Stripe from 'stripe';
import { start_mongo } from '$lib/db/mongooseConnection';
import Papers from '$lib/db/models/Paper';
import Reviews from '$lib/db/models/Review';
import Users from '$lib/db/models/User';
import { emitEvent } from '$lib/services/EventService';
import {
	connectedAccountStatusFromAccount,
	createReviewerTransfer,
	getConnectedAccountStatus,
	getReviewerPayoutAmountCents,
	getReviewerPayoutCurrency,
	reviewerPaymentsStatusFields,
	type ConnectedAccountStatus
} from '$lib/services/stripeConnect';
import { getStripeClient } from './stripeClient';

/** Only the final (round 2) review is paid. */
export const PAYABLE_REVIEW_ROUND = 2;

/** A payout lock older than this is considered abandoned (crash mid-payout). */
export const PAYOUT_CLAIM_STALE_MS = 15 * 60 * 1000;

const PENDING_PAYOUT_STATUSES = new Set(['pending_connect', 'failed']);

export type ReviewerPayoutOutcome =
	| {
			status: 'paid';
			alreadyPaid: boolean;
			transferId: string;
			amountCents: number;
			currency: string;
			paidAt?: Date;
	  }
	| { status: 'pending_connect'; reason: string; accountStatus?: ConnectedAccountStatus }
	| { status: 'failed'; reason: string }
	| {
			status: 'skipped';
			reason:
				| 'paper_not_found'
				| 'response_not_found'
				| 'final_review_not_found'
				| 'payout_in_progress';
	  };

function paperLookup(paperId: string) {
	return { $or: [{ id: String(paperId) }, { _id: String(paperId) }] };
}

function payoutIdempotencyKey(paperId: string, reviewerId: string, reviewId: string) {
	return `reviewer-payout:${paperId}:${reviewerId}:${reviewId}`;
}

/**
 * Pending payouts are counted once in User.reviewerPayments.pendingPayoutCents:
 * when a response first enters pending_connect/failed. Retrying a payout that
 * is already pending must not count it again.
 */
export function pendingPayoutDelta(input: {
	previousStatus: string | undefined | null;
	nextStatus: 'paid' | 'pending_connect' | 'failed';
	amountCents: number;
}) {
	const wasPending = PENDING_PAYOUT_STATUSES.has(String(input.previousStatus ?? ''));
	const isPending = PENDING_PAYOUT_STATUSES.has(input.nextStatus);
	if (isPending && !wasPending) return input.amountCents;
	if (!isPending && wasPending) return -input.amountCents;
	return 0;
}

async function loadFinalReview(paperId: string, reviewerId: string, reviewId?: string) {
	const query: Record<string, unknown> = {
		paperId,
		reviewerId,
		reviewRound: PAYABLE_REVIEW_ROUND,
		status: 'submitted'
	};
	if (reviewId) {
		query.$or = [{ id: reviewId }, { _id: reviewId }];
	}
	return Reviews.findOne(query).sort({ submissionDate: -1 }).lean<any>();
}

/**
 * Takes the per-response payout lock. Only one request can move a response
 * into "processing", which is what prevents two concurrent calls from paying
 * the same review twice.
 */
async function claimPayout(paperId: string, reviewerId: string, now: Date) {
	const staleBefore = new Date(now.getTime() - PAYOUT_CLAIM_STALE_MS);
	const claimable = {
		reviewerId,
		$or: [
			{ payoutStatus: { $nin: ['paid', 'processing'] } },
			{ payoutStatus: 'processing', payoutClaimedAt: { $lt: staleBefore } },
			{ payoutStatus: 'processing', payoutClaimedAt: { $exists: false } }
		]
	};

	const result = await Papers.updateOne(
		{ ...paperLookup(paperId), 'peer_review.responses': { $elemMatch: claimable } },
		{
			$set: {
				'peer_review.responses.$[response].payoutStatus': 'processing',
				'peer_review.responses.$[response].payoutClaimedAt': now
			}
		},
		{ arrayFilters: [{ 'response.reviewerId': reviewerId }] }
	);

	return result.modifiedCount > 0;
}

async function finishPayout(input: {
	paperId: string;
	reviewerId: string;
	status: 'paid' | 'pending_connect' | 'failed';
	amountCents: number;
	failureReason?: string | null;
	transferId?: string;
	paidAt?: Date;
}) {
	const set: Record<string, unknown> = {
		'peer_review.responses.$[response].payoutStatus': input.status,
		'peer_review.responses.$[response].payoutAmount': input.amountCents,
		'peer_review.responses.$[response].payoutFailureReason': input.failureReason ?? null
	};
	if (input.transferId)
		set['peer_review.responses.$[response].payoutTransferId'] = input.transferId;
	if (input.paidAt) set['peer_review.responses.$[response].payoutAt'] = input.paidAt;

	await Papers.updateOne(
		paperLookup(input.paperId),
		{ $set: set, $unset: { 'peer_review.responses.$[response].payoutClaimedAt': '' } },
		{ arrayFilters: [{ 'response.reviewerId': input.reviewerId }] }
	);
}

/**
 * A stale lock means a previous run may have created the transfer and then
 * crashed. Stripe idempotency keys expire after 24h, so look the transfer up
 * by its metadata before creating a new one.
 */
async function findExistingTransfer(
	stripe: Stripe,
	destinationAccountId: string,
	reviewId: string,
	reviewerId: string
) {
	const transfers = await stripe.transfers.list({ destination: destinationAccountId, limit: 100 });
	return (
		transfers.data.find(
			(transfer) =>
				transfer.metadata?.type === 'reviewer_payout' &&
				transfer.metadata?.reviewId === reviewId &&
				transfer.metadata?.reviewerId === reviewerId &&
				!transfer.reversed
		) ?? null
	);
}

/**
 * Pays a reviewer for their final review through Stripe Connect. Safe to call
 * any number of times: it pays at most once per review and keeps
 * User.reviewerPayments totals consistent.
 */
export async function processReviewerPayout(input: {
	paperId: string;
	reviewerId: string;
	reviewId?: string;
	actorId?: string | null;
}): Promise<ReviewerPayoutOutcome> {
	await start_mongo();
	const now = new Date();

	const paper: any = await Papers.findOne(paperLookup(input.paperId)).lean();
	if (!paper) return { status: 'skipped', reason: 'paper_not_found' };
	const paperId = String(paper.id || paper._id);

	const response = (paper.peer_review?.responses ?? []).find(
		(r: any) => String(r?.reviewerId ?? '') === input.reviewerId
	);
	if (!response) return { status: 'skipped', reason: 'response_not_found' };

	if (response.payoutStatus === 'paid' && response.payoutTransferId) {
		return {
			status: 'paid',
			alreadyPaid: true,
			transferId: response.payoutTransferId,
			amountCents: Number(response.payoutAmount ?? 0),
			currency: getReviewerPayoutCurrency(),
			paidAt: response.payoutAt
		};
	}

	const finalReview = await loadFinalReview(paperId, input.reviewerId, input.reviewId);
	if (!finalReview) return { status: 'skipped', reason: 'final_review_not_found' };
	const reviewId = String(finalReview.id || finalReview._id);

	const previousStatus = response.payoutStatus as string | undefined;
	const recoveringStaleClaim = previousStatus === 'processing';
	if (!(await claimPayout(paperId, input.reviewerId, now))) {
		return { status: 'skipped', reason: 'payout_in_progress' };
	}

	const amountCents = getReviewerPayoutAmountCents();
	const currency = getReviewerPayoutCurrency();

	const settle = async (
		status: 'paid' | 'pending_connect' | 'failed',
		details: { failureReason?: string; transferId?: string; userSet?: Record<string, unknown> } = {}
	) => {
		await finishPayout({
			paperId,
			reviewerId: input.reviewerId,
			status,
			amountCents,
			failureReason: details.failureReason ?? null,
			transferId: details.transferId,
			paidAt: status === 'paid' ? now : undefined
		});

		const inc: Record<string, number> = {};
		const pendingDelta = pendingPayoutDelta({
			previousStatus: recoveringStaleClaim ? undefined : previousStatus,
			nextStatus: status,
			amountCents
		});
		if (pendingDelta) inc['reviewerPayments.pendingPayoutCents'] = pendingDelta;
		if (status === 'paid') {
			inc['reviewerPayments.totalEarnedCents'] = amountCents;
			inc['reviewerPayments.totalPaidOutCents'] = amountCents;
		}

		const set: Record<string, unknown> = { ...(details.userSet ?? {}) };
		if (status === 'paid') set['reviewerPayments.lastPayoutAt'] = now;

		const userUpdate: Record<string, unknown> = {};
		if (Object.keys(inc).length) userUpdate.$inc = inc;
		if (Object.keys(set).length) userUpdate.$set = set;
		if (Object.keys(userUpdate).length) {
			await Users.updateOne({ id: input.reviewerId }, userUpdate);
		}
	};

	try {
		const reviewer: any = await Users.findOne({ id: input.reviewerId })
			.select('id reviewerPayments')
			.lean();
		if (!reviewer) {
			await settle('failed', { failureReason: 'Reviewer not found' });
			return { status: 'failed', reason: 'Reviewer not found' };
		}

		const stripe = getStripeClient();
		if (!stripe) {
			const reason = 'Stripe is not configured on the server';
			await settle('failed', { failureReason: reason });
			return { status: 'failed', reason };
		}

		const accountId = String(reviewer.reviewerPayments?.stripeConnectAccountId ?? '');
		if (!accountId) {
			const reason = 'Reviewer has not connected a Stripe account';
			await settle('pending_connect', { failureReason: reason });
			return { status: 'pending_connect', reason };
		}

		const accountStatus = await getConnectedAccountStatus(stripe, accountId);
		const userSet = Object.fromEntries(
			Object.entries(reviewerPaymentsStatusFields(accountStatus, reviewer.reviewerPayments)).map(
				([key, value]) => [`reviewerPayments.${key}`, value]
			)
		);

		if (!accountStatus.onboardingComplete) {
			const reason = 'Stripe account onboarding is not complete';
			await settle('pending_connect', { failureReason: reason, userSet });
			return { status: 'pending_connect', reason, accountStatus };
		}

		const existingTransfer = recoveringStaleClaim
			? await findExistingTransfer(stripe, accountId, reviewId, input.reviewerId)
			: null;
		const transfer =
			existingTransfer ??
			(await createReviewerTransfer(stripe, {
				amount: amountCents,
				currency,
				destinationAccountId: accountId,
				paperId,
				reviewerId: input.reviewerId,
				reviewId,
				reviewRound: PAYABLE_REVIEW_ROUND,
				idempotencyKey: payoutIdempotencyKey(paperId, input.reviewerId, reviewId)
			}));

		await settle('paid', { transferId: transfer.id, userSet });

		try {
			await emitEvent({
				type: 'reviewer.payout.paid',
				actorId: input.actorId ?? null,
				recipients: [input.reviewerId],
				entityType: 'review',
				entityId: reviewId,
				metadata: {
					paperId,
					paperTitle: paper.title,
					reviewId,
					reviewerId: input.reviewerId,
					amount: amountCents,
					currency,
					transferId: transfer.id,
					recipientRoles: { [input.reviewerId]: 'reviewer' }
				}
			});
		} catch (eventError) {
			console.error('Failed to emit reviewer payout paid event:', eventError);
		}

		return {
			status: 'paid',
			alreadyPaid: false,
			transferId: transfer.id,
			amountCents,
			currency,
			paidAt: now
		};
	} catch (error) {
		const reason = error instanceof Error ? error.message : 'Failed to create transfer';
		console.error('Reviewer payout failed:', error);
		await settle('failed', { failureReason: reason });
		return { status: 'failed', reason };
	}
}

/**
 * Handles Stripe Connect `account.updated`: mirrors the account status onto
 * the reviewer and, once onboarding is complete, retries every payout that
 * was waiting for it.
 */
export async function syncConnectedAccountFromStripe(account: Stripe.Account) {
	await start_mongo();
	const reviewer: any = await Users.findOne({
		'reviewerPayments.stripeConnectAccountId': account.id
	})
		.select('id reviewerPayments')
		.lean();
	if (!reviewer) return { updated: false, retried: 0 };

	const status = connectedAccountStatusFromAccount(account);
	const fields = reviewerPaymentsStatusFields(status, reviewer.reviewerPayments);
	await Users.updateOne(
		{ id: reviewer.id },
		{
			$set: Object.fromEntries(
				Object.entries(fields).map(([key, value]) => [`reviewerPayments.${key}`, value])
			)
		}
	);

	if (!status.onboardingComplete) return { updated: true, retried: 0 };

	const papers: any[] = await Papers.find({
		'peer_review.responses': {
			$elemMatch: { reviewerId: reviewer.id, payoutStatus: { $in: [...PENDING_PAYOUT_STATUSES] } }
		}
	})
		.select('id _id')
		.lean();

	let retried = 0;
	for (const pendingPaper of papers) {
		await processReviewerPayout({
			paperId: String(pendingPaper.id || pendingPaper._id),
			reviewerId: String(reviewer.id)
		});
		retried++;
	}

	return { updated: true, retried };
}
