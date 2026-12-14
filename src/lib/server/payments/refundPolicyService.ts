import type Stripe from 'stripe';
import { start_mongo } from '$lib/db/mongooseConnection';
import Papers from '$lib/db/models/Paper';
import PaymentAttempts from '$lib/db/models/PaymentAttempt';
import UserRoleAssignment from '$lib/db/models/UserRoleAssignment';
import { SUPER_ADMIN_ROLE_KEY } from '$lib/server/authorization/permissions';
import { emitEvent } from '$lib/services/EventService';

/**
 * Refund policy (option A, see the "SciLedger payment system" project doc):
 * no refund once any reviewer of the paper has been paid. Refunds are issued
 * in the Stripe dashboard, so the app cannot block them; when one arrives for
 * a paper with a paid reviewer payout, it is recorded on the payment attempt
 * and the platform admins are told.
 */

/** Global roles that run the platform and must hear about policy breaches. */
export const PLATFORM_ADMIN_ROLE_KEYS = [SUPER_ADMIN_ROLE_KEY, 'Admin'];

export type PaidReviewerPayout = {
	reviewerId: string;
	amountCents: number;
	transferId: string | null;
};

export async function findPlatformAdminIds(): Promise<string[]> {
	const ids = (await UserRoleAssignment.distinct('userId', {
		roleKey: { $in: PLATFORM_ADMIN_ROLE_KEYS },
		scopeType: 'global',
		isActive: true
	})) as string[];
	return [...new Set(ids.filter(Boolean).map(String))];
}

export function paidReviewerPayouts(paper: any): PaidReviewerPayout[] {
	return (paper?.peer_review?.responses ?? [])
		.filter((response: any) => response?.payoutStatus === 'paid')
		.map((response: any) => ({
			reviewerId: String(response.reviewerId ?? ''),
			amountCents: Number(response.payoutAmount ?? 0),
			transferId: response.payoutTransferId ? String(response.payoutTransferId) : null
		}));
}

/**
 * Called after a payment attempt is synced with Stripe. Does nothing unless
 * the charge shows a refund and the paper already paid a reviewer. Records
 * the breach once per refunded amount: the update only matches while the
 * stored amount is lower, so `charge.refunded` and `charge.refund.updated` for
 * the same refund (or a concurrent retry) notify the admins a single time.
 */
export async function enforceRefundAfterPayoutPolicy(input: {
	attempt: any;
	charge: Stripe.Charge | null | undefined;
	stripeEventId?: string;
}): Promise<{ recorded: boolean; reason?: string }> {
	const { attempt, charge } = input;
	const amountRefunded = Number(charge?.amount_refunded ?? 0);
	if (!attempt || !charge || amountRefunded <= 0) return { recorded: false, reason: 'no_refund' };

	await start_mongo();
	const paperId = String(attempt.paperId);
	const paper: any = await Papers.findOne({ $or: [{ id: paperId }, { _id: paperId }] })
		.select('id title peer_review.responses')
		.lean();
	const paidPayouts = paidReviewerPayouts(paper);
	if (paidPayouts.length === 0) return { recorded: false, reason: 'no_paid_payout' };

	const paidOutCents = paidPayouts.reduce((sum, payout) => sum + payout.amountCents, 0);
	const detectedAt = new Date();
	const record = {
		detectedAt: detectedAt.toISOString(),
		chargeId: charge.id,
		amountRefunded,
		fullyRefunded: !!charge.refunded,
		paidOutCents,
		paidPayouts,
		stripeEventId: input.stripeEventId ?? null
	};

	const attemptId = String(attempt.id || attempt._id);
	const updated = await PaymentAttempts.findOneAndUpdate(
		{
			id: attemptId,
			$or: [
				{ 'metadata.refundAfterPayout': { $exists: false } },
				{ 'metadata.refundAfterPayout.amountRefunded': { $lt: amountRefunded } }
			]
		},
		{
			$set: { 'metadata.refundAfterPayout': record },
			$push: {
				statusHistory: {
					status: attempt.status,
					message: 'refund_after_reviewer_payout',
					stripeEventId: input.stripeEventId,
					createdAt: detectedAt
				}
			}
		},
		{ new: true }
	);
	if (!updated) return { recorded: false, reason: 'already_recorded' };

	try {
		const adminIds = await findPlatformAdminIds();
		if (adminIds.length === 0) {
			console.warn(
				`Refund after reviewer payout on paper ${paperId}, but no platform admin to notify.`
			);
		} else {
			await emitEvent({
				type: 'payment.refund_after_payout',
				actorId: null,
				recipients: adminIds,
				entityType: 'paper',
				entityId: paperId,
				metadata: {
					paperId,
					paperTitle: paper?.title,
					amount: amountRefunded,
					currency: charge.currency,
					paidOutCents,
					paidPayoutCount: paidPayouts.length,
					fullyRefunded: !!charge.refunded,
					chargeId: charge.id,
					paymentAttemptId: attemptId,
					recipientRoles: Object.fromEntries(adminIds.map((id) => [id, 'admin']))
				}
			});
		}
	} catch (error) {
		// The breach is already recorded on the attempt; a lost alert must not fail the webhook.
		console.error('Failed to notify admins about a refund after reviewer payout:', error);
	}

	return { recorded: true };
}
