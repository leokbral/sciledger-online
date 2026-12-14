import crypto from 'crypto';
import type mongoose from 'mongoose';
import type Stripe from 'stripe';
import { start_mongo } from '$lib/db/mongooseConnection';
import Papers from '$lib/db/models/Paper';
import Hubs from '$lib/db/models/Hub';
import PaymentAttempts from '$lib/db/models/PaymentAttempt';
import { hasHubPublication } from '$lib/helpers/paperPublicationModel';
import type {
	PaperPaymentPolicy,
	PaymentAttemptPurpose,
	PaymentAttemptStatus
} from '$lib/types/PaymentAttempt';
import { emitEvent } from '$lib/services/EventService';
import { getPaperPaymentConfig } from './paymentConfig';
import { getStripeClient } from './stripeClient';
import { enforceRefundAfterPayoutPolicy } from './refundPolicyService';

export const STANDALONE_SUBMISSION_PURPOSE: PaymentAttemptPurpose = 'standalone_submission';
export const DEFAULT_HUB_PAYMENT_POLICY: PaperPaymentPolicy = 'publication';
export const PLATFORM_PAYMENT_POLICY_VERSION = 'platform-paper-payment-v1';

export type PaperPaymentState =
	| 'not_required'
	| 'required'
	| 'unpaid'
	| 'processing'
	| 'requires_action'
	| 'authorized'
	| 'captured'
	| 'failed'
	| 'cancelled'
	| 'refunded'
	| 'retry_required';

export type QueryOptions = {
	session?: mongoose.ClientSession | null;
};

export class PaymentDomainError extends Error {
	status: number;
	code: string;
	details?: Record<string, unknown>;

	constructor(
		message: string,
		status = 400,
		code = 'paper_payment_error',
		details?: Record<string, unknown>
	) {
		super(message);
		this.name = 'PaymentDomainError';
		this.status = status;
		this.code = code;
		this.details = details;
	}
}

function paperLookup(paperId: string) {
	return { $or: [{ id: String(paperId) }, { _id: String(paperId) }] };
}

function maybeSession<T>(query: T, session?: mongoose.ClientSession | null) {
	const sessionableQuery = query as T & { session?: (session: mongoose.ClientSession | null) => T };
	return session && sessionableQuery.session ? sessionableQuery.session(session) : query;
}

function normalizeId(value: any): string {
	if (!value) return '';
	if (typeof value === 'string') return value;
	if (typeof value === 'number') return String(value);
	if (value.id) return String(value.id);
	if (value._id) return String(value._id);
	return String(value);
}

function uniqueIds(values: unknown[]) {
	return [...new Set(values.map(normalizeId).filter(Boolean))];
}

function getPaperAuthorAliases(paper: any) {
	return uniqueIds([
		paper?.submittedBy,
		paper?.mainAuthor,
		paper?.correspondingAuthor,
		...(Array.isArray(paper?.coAuthors) ? paper.coAuthors : []),
		...(Array.isArray(paper?.authors) ? paper.authors : [])
	]);
}

function getHubIdFromPaper(paper: any) {
	const hubId = normalizeId(paper?.hubId);
	const hub = normalizeId(paper?.hub);
	return hubId || hub || null;
}

function isValidPaperPaymentPolicy(value: unknown): value is PaperPaymentPolicy {
	return value === 'submission' || value === 'review' || value === 'publication';
}

function stateRequiresRetry(status: string | undefined) {
	return status === 'failed' || status === 'cancelled' || status === 'expired';
}

function expandedLatestCharge(paymentIntent: Stripe.PaymentIntent): Stripe.Charge | null {
	const latestCharge = paymentIntent.latest_charge as Stripe.Charge | string | null | undefined;
	return latestCharge && typeof latestCharge === 'object' ? latestCharge : null;
}

function chargeReceiptUrl(paymentIntent: Stripe.PaymentIntent) {
	return expandedLatestCharge(paymentIntent)?.receipt_url ?? undefined;
}

function paymentMethodId(paymentIntent: Stripe.PaymentIntent) {
	const method = paymentIntent.payment_method;
	if (!method) return undefined;
	return typeof method === 'string' ? method : method.id;
}

function customerId(paymentIntent: Stripe.PaymentIntent) {
	const customer = paymentIntent.customer;
	if (!customer) return undefined;
	return typeof customer === 'string' ? customer : customer.id;
}

function captureMethodFromIntent(paymentIntent: Stripe.PaymentIntent) {
	return paymentIntent.capture_method === 'manual' ? 'manual' : 'automatic';
}

function currentTimestampFields(status: PaymentAttemptStatus, now: Date) {
	if (status === 'captured') return { capturedAt: now };
	if (status === 'authorized') return { authorizedAt: now };
	if (status === 'failed') return { failedAt: now };
	if (status === 'refunded') return { refundedAt: now };
	if (status === 'cancelled' || status === 'expired') return { cancelledAt: now };
	return {};
}

function getPaymentHoldStatus(status: PaymentAttemptStatus) {
	if (status === 'authorized') return 'authorized';
	if (status === 'captured') return 'captured';
	if (status === 'failed') return 'failed';
	if (status === 'cancelled') return 'cancelled';
	if (status === 'expired') return 'expired';
	if (status === 'refunded') return 'refunded';
	return 'pending';
}

/**
 * Stripe can deliver webhooks out of order, and a reconcile call can race a
 * webhook. A captured payment may only move forward to "refunded"; any other
 * transition away from a final state is ignored.
 */
export function resolveNextAttemptStatus(
	previous: PaymentAttemptStatus | undefined,
	next: PaymentAttemptStatus
): PaymentAttemptStatus {
	if (previous === 'refunded') return 'refunded';
	if (previous === 'captured' && next !== 'refunded') return 'captured';
	return next;
}

const PAYMENT_EVENT_BY_STATUS: Partial<Record<PaymentAttemptStatus, string>> = {
	captured: 'payment.captured',
	failed: 'payment.failed',
	refunded: 'payment.refunded'
};

function ensureStripeConfigured(stripe: Stripe | null): Stripe {
	if (!stripe) {
		throw new PaymentDomainError(
			'Stripe is not configured on the server.',
			500,
			'stripe_not_configured'
		);
	}
	return stripe;
}

export function isStandalonePaper(paper: any): boolean {
	return !hasHubPublication(paper);
}

export function paymentPurposeForPolicy(input: {
	isStandalone: boolean;
	policy: PaperPaymentPolicy;
}): PaymentAttemptPurpose {
	if (input.isStandalone) return STANDALONE_SUBMISSION_PURPOSE;
	if (input.policy === 'submission') return 'hub_submission';
	if (input.policy === 'review') return 'hub_review';
	return 'hub_publication';
}

export async function resolvePaperPaymentPolicy(
	paper: any,
	options: QueryOptions = {}
): Promise<{
	isStandalone: boolean;
	hubId: string | null;
	hub: any | null;
	policy: PaperPaymentPolicy;
	purpose: PaymentAttemptPurpose;
	policyVersion: string;
}> {
	const standalone = isStandalonePaper(paper);
	if (standalone) {
		return {
			isStandalone: true,
			hubId: null,
			hub: null,
			policy: 'submission',
			purpose: STANDALONE_SUBMISSION_PURPOSE,
			policyVersion: PLATFORM_PAYMENT_POLICY_VERSION
		};
	}

	const populatedHub = typeof paper?.hubId === 'object' ? paper.hubId : paper?.hub;
	const hubId = getHubIdFromPaper(paper);
	let hub = populatedHub && typeof populatedHub === 'object' ? populatedHub : null;

	if (!hub && hubId) {
		hub = await maybeSession(
			Hubs.findOne({ $or: [{ id: hubId }, { _id: hubId }] }),
			options.session
		).lean();
	}

	const configuredPolicy = hub?.billing?.paperPaymentPolicy;
	const policy = isValidPaperPaymentPolicy(configuredPolicy)
		? configuredPolicy
		: DEFAULT_HUB_PAYMENT_POLICY;
	const policyVersion = String(hub?.billing?.policyVersion || 'hub-billing-v1');

	return {
		isStandalone: false,
		hubId,
		hub,
		policy,
		purpose: paymentPurposeForPolicy({ isStandalone: false, policy }),
		policyVersion: hubId ? `hub:${hubId}:${policyVersion}:${policy}` : `${policyVersion}:${policy}`
	};
}

export function mapStripePaymentIntentStatus(
	paymentIntent: Stripe.PaymentIntent
): PaymentAttemptStatus {
	if (paymentIntent.status === 'succeeded') {
		return expandedLatestCharge(paymentIntent)?.refunded ? 'refunded' : 'captured';
	}
	if (paymentIntent.status === 'requires_capture') return 'authorized';
	if (paymentIntent.status === 'processing') return 'processing';
	if (paymentIntent.status === 'requires_action') return 'requires_action';
	if (paymentIntent.status === 'canceled') return 'cancelled';
	if (paymentIntent.status === 'requires_payment_method') {
		return paymentIntent.last_payment_error ? 'failed' : 'pending';
	}
	return 'processing';
}

export function resolvePaperPaymentState(paper: any, attempt: any | null): PaperPaymentState {
	if (!paper) return 'not_required';
	if (!attempt) return 'unpaid';
	if (attempt.status === 'captured') return 'captured';
	if (attempt.status === 'refunded') return 'refunded';
	if (attempt.status === 'authorized') return 'authorized';
	if (attempt.status === 'requires_action') return 'requires_action';
	if (attempt.status === 'processing' || attempt.status === 'pending') return 'processing';
	if (stateRequiresRetry(attempt.status)) return 'retry_required';
	return 'required';
}

export function assertUserCanManagePaperPayment(user: any, paper: any) {
	const userId = normalizeId(user);
	if (!userId || !getPaperAuthorAliases(paper).includes(userId)) {
		throw new PaymentDomainError(
			'You cannot manage payment for this paper.',
			403,
			'paper_payment_forbidden'
		);
	}
}

function actionRequiresPayment(
	action: string | undefined,
	resolved: Awaited<ReturnType<typeof resolvePaperPaymentPolicy>>
) {
	if (!action) return true;
	if (action === 'paper.submit') return resolved.isStandalone || resolved.policy === 'submission';
	if (action === 'paper.sendToReview') {
		return (
			resolved.isStandalone || resolved.policy === 'submission' || resolved.policy === 'review'
		);
	}
	if (action === 'paper.publish' || action === 'paper.publishStandalone') return true;
	return false;
}

function reviewerInvitationRequiresPayment(
	resolved: Awaited<ReturnType<typeof resolvePaperPaymentPolicy>>
) {
	return resolved.isStandalone || resolved.policy === 'submission' || resolved.policy === 'review';
}

function assertPaperStatusAllowsPayment(
	paper: any,
	resolved: Awaited<ReturnType<typeof resolvePaperPaymentPolicy>>
) {
	const status = String(paper?.status ?? '');
	if (resolved.purpose === 'standalone_submission' || resolved.purpose === 'hub_submission') {
		if (status !== 'draft') {
			throw new PaymentDomainError(
				'Submission payment can only be started while the paper is a draft.',
				409,
				'payment_not_available_for_status',
				{ status, purpose: resolved.purpose }
			);
		}
		return;
	}

	if (resolved.purpose === 'hub_review') {
		if (status !== 'reviewer assignment') {
			throw new PaymentDomainError(
				'Review payment can only be started after submission and before review begins.',
				409,
				'payment_not_available_for_status',
				{ status, purpose: resolved.purpose }
			);
		}
		return;
	}

	const publicationPaymentStatuses = new Set([
		'reviewer assignment',
		'awaiting final decision',
		'accepted',
		'needing corrections',
		'under correction'
	]);
	if (!publicationPaymentStatuses.has(status)) {
		throw new PaymentDomainError(
			'Publication payment can only be started after editorial finalization and before publication.',
			409,
			'payment_not_available_for_status',
			{ status, purpose: resolved.purpose }
		);
	}
}

function hasMatchingPaymentPolicyAcceptance(
	paper: any,
	user: any,
	resolved: Awaited<ReturnType<typeof resolvePaperPaymentPolicy>>
) {
	const acceptance = paper?.paymentPolicyAcceptance;
	if (!acceptance?.acceptedAt) return false;
	if (normalizeId(acceptance.userId) !== normalizeId(user)) return false;
	return String(acceptance.policyVersion ?? '') === resolved.policyVersion;
}

async function persistPaymentPolicyAcceptance(
	paper: any,
	user: any,
	resolved: Awaited<ReturnType<typeof resolvePaperPaymentPolicy>>,
	options: QueryOptions = {}
) {
	const acceptedAt = new Date();
	const paperId = normalizeId(paper?.id) || normalizeId(paper?._id);
	const acceptance = {
		policyVersion: resolved.policyVersion,
		acceptedAt,
		userId: normalizeId(user),
		paperId,
		hubId: resolved.hubId
	};
	await maybeSession(
		Papers.updateOne(paperLookup(paperId), { $set: { paymentPolicyAcceptance: acceptance } }),
		options.session
	);
	paper.paymentPolicyAcceptance = acceptance;
}

async function assertPaymentPolicyAcceptedForCharge(input: {
	paper: any;
	user: any;
	resolved: Awaited<ReturnType<typeof resolvePaperPaymentPolicy>>;
	acceptPaymentPolicy?: boolean;
	options?: QueryOptions;
}) {
	if (hasMatchingPaymentPolicyAcceptance(input.paper, input.user, input.resolved)) return;
	if (!input.acceptPaymentPolicy) {
		throw new PaymentDomainError(
			'Payment policy acceptance is required before creating a paper payment.',
			400,
			'payment_policy_acceptance_required',
			{ policyVersion: input.resolved.policyVersion }
		);
	}
	await persistPaymentPolicyAcceptance(input.paper, input.user, input.resolved, input.options);
}

async function loadPaperById(paperId: string, options: QueryOptions = {}) {
	const paper = await maybeSession(Papers.findOne(paperLookup(paperId)), options.session);
	if (!paper) throw new PaymentDomainError('Paper not found.', 404, 'paper_not_found');
	return paper;
}

async function findCurrentAttemptForPaper(
	paperId: string,
	purpose: PaymentAttemptPurpose,
	options: QueryOptions = {}
) {
	return maybeSession(
		PaymentAttempts.findOne({ paperId, purpose, isCurrent: true }).sort({ createdAt: -1 }),
		options.session
	);
}

async function findLatestAttemptForPaper(
	paperId: string,
	purpose: PaymentAttemptPurpose,
	options: QueryOptions = {}
) {
	// Read-only lookup: a plain object, so callers can return it in page data.
	return maybeSession(
		PaymentAttempts.findOne({ paperId, purpose }).sort({ createdAt: -1 }).lean(),
		options.session
	);
}

async function findLatestCapturedAttemptForPaper(
	paperId: string,
	purpose: PaymentAttemptPurpose,
	options: QueryOptions = {}
) {
	return maybeSession(
		PaymentAttempts.findOne({ paperId, purpose, status: 'captured' })
			.sort({ capturedAt: -1, createdAt: -1 })
			.lean(),
		options.session
	);
}

async function markOtherAttemptsNotCurrent(input: {
	paperId: string;
	purpose: PaymentAttemptPurpose;
	exceptAttemptId?: string;
}) {
	await PaymentAttempts.updateMany(
		{
			paperId: input.paperId,
			purpose: input.purpose,
			...(input.exceptAttemptId ? { id: { $ne: input.exceptAttemptId } } : {})
		},
		{ $set: { isCurrent: false } }
	);
}

async function emitPaymentStatusEvent(attempt: any, paymentIntent: Stripe.PaymentIntent) {
	const eventType = PAYMENT_EVENT_BY_STATUS[attempt.status as PaymentAttemptStatus];
	if (!eventType || !attempt.userId) return;

	try {
		const paper: any = await Papers.findOne(paperLookup(String(attempt.paperId)))
			.select('id title')
			.lean();
		await emitEvent({
			type: eventType,
			actorId: null,
			recipients: [String(attempt.userId)],
			entityType: 'paper',
			entityId: String(attempt.paperId),
			metadata: {
				paperId: String(attempt.paperId),
				paperTitle: paper?.title,
				hubId: attempt.hubId ?? null,
				purpose: attempt.purpose,
				amount: paymentIntent.amount,
				currency: paymentIntent.currency,
				paymentStatus: attempt.status,
				stripePaymentIntentId: paymentIntent.id,
				failureReason: attempt.status === 'failed' ? attempt.failureReason : undefined,
				receiptUrl: attempt.receiptUrl,
				recipientRoles: { [String(attempt.userId)]: 'author' }
			}
		});
	} catch (error) {
		console.error(`Failed to emit ${eventType} event:`, error);
	}
}

/**
 * Applies the latest PaymentIntent state to the attempt with one atomic
 * update (so concurrent webhooks and reconciles never drop each other's
 * event ids) and mirrors the current attempt onto Paper.paymentHold.
 */
async function syncAttemptFromPaymentIntent(input: {
	attempt: any;
	paymentIntent: Stripe.PaymentIntent;
	stripeEventId?: string;
	eventType?: string;
}) {
	const { attempt, paymentIntent, stripeEventId, eventType } = input;
	const now = new Date();
	const previousStatus = attempt.status as PaymentAttemptStatus | undefined;
	const nextStatus = resolveNextAttemptStatus(
		previousStatus,
		mapStripePaymentIntentStatus(paymentIntent)
	);
	const statusChanged = previousStatus !== nextStatus;
	const captureMethod = captureMethodFromIntent(paymentIntent);
	const latestCharge = expandedLatestCharge(paymentIntent);

	const set: Record<string, unknown> = {
		providerStatus: paymentIntent.status,
		status: nextStatus,
		amountCents: paymentIntent.amount,
		currency: paymentIntent.currency,
		captureMethod,
		updatedAt: now
	};
	const failureReason = paymentIntent.last_payment_error?.message;
	if (failureReason) set.failureReason = failureReason;
	const receiptUrl = chargeReceiptUrl(paymentIntent);
	if (receiptUrl) set.receiptUrl = receiptUrl;
	const nextPaymentMethodId = paymentMethodId(paymentIntent);
	if (nextPaymentMethodId) set.providerPaymentMethodId = nextPaymentMethodId;
	const nextCustomerId = customerId(paymentIntent);
	if (nextCustomerId) set.providerCustomerId = nextCustomerId;
	if (statusChanged) Object.assign(set, currentTimestampFields(nextStatus, now));
	if (latestCharge && latestCharge.amount_refunded > 0) {
		set['metadata.lastRefund'] = {
			chargeId: latestCharge.id,
			amountRefunded: latestCharge.amount_refunded,
			refunded: latestCharge.refunded,
			recordedAt: now.toISOString()
		};
	}
	if (nextStatus === 'captured' && statusChanged) set.isCurrent = true;

	const update: Record<string, unknown> = { $set: set };
	if (statusChanged || stripeEventId) {
		update.$push = {
			statusHistory: {
				status: nextStatus,
				providerStatus: paymentIntent.status,
				message: eventType,
				stripeEventId,
				createdAt: now
			}
		};
	}
	if (stripeEventId) update.$addToSet = { stripeEventIds: stripeEventId };

	const attemptId = String(attempt.id || attempt._id);
	const synced: any =
		(await PaymentAttempts.findOneAndUpdate({ id: attemptId }, update, { new: true })) ?? attempt;

	if (nextStatus === 'captured' && statusChanged) {
		await markOtherAttemptsNotCurrent({
			paperId: String(synced.paperId),
			purpose: synced.purpose,
			exceptAttemptId: attemptId
		});
	}

	// Only the current attempt describes the paper's payment: a late webhook
	// for a superseded PaymentIntent must not overwrite it.
	if (synced.isCurrent) {
		await Papers.updateOne(paperLookup(String(synced.paperId)), {
			$set: {
				paymentHold: {
					stripePaymentIntentId: paymentIntent.id,
					purpose: synced.purpose,
					paymentMethodId: synced.providerPaymentMethodId,
					customerId: synced.providerCustomerId,
					captureMethod,
					status: getPaymentHoldStatus(nextStatus),
					amount: paymentIntent.amount,
					currency: paymentIntent.currency,
					authorizedAt: synced.authorizedAt,
					capturedAt: synced.capturedAt,
					releasedAt: nextStatus === 'cancelled' ? (synced.cancelledAt ?? now) : undefined,
					failureReason: synced.failureReason,
					receiptUrl: synced.receiptUrl
				}
			}
		});
	}

	if (statusChanged) {
		await emitPaymentStatusEvent(synced, paymentIntent);
	}

	// Refund policy: a refund after a reviewer was paid is recorded and reported.
	await enforceRefundAfterPayoutPolicy({ attempt: synced, charge: latestCharge, stripeEventId });

	return synced;
}

export async function getPaperPaymentRequirement(
	paper: any,
	options: QueryOptions & { action?: string } = {}
) {
	const resolved = await resolvePaperPaymentPolicy(paper, options);
	const amount = getPaperPaymentConfig(resolved.purpose);
	const paperId = normalizeId(paper?.id) || normalizeId(paper?._id);
	const attempt =
		(await findLatestCapturedAttemptForPaper(paperId, resolved.purpose, options)) ??
		(await findLatestAttemptForPaper(paperId, resolved.purpose, options));
	const state = resolvePaperPaymentState(paper, attempt);
	const required = actionRequiresPayment(options.action, resolved);

	return {
		required,
		policy: resolved.policy,
		purpose: resolved.purpose,
		policyVersion: resolved.policyVersion,
		hubId: resolved.hubId,
		amountCents: amount.amountCents,
		currency: amount.currency,
		state,
		attempt
	};
}

export async function getPaperPaymentGate(
	paper: any,
	options: QueryOptions & { action?: string; reviewerInvitation?: boolean } = {}
) {
	const resolved = await resolvePaperPaymentPolicy(paper, options);
	const amount = getPaperPaymentConfig(resolved.purpose);
	const paperId = normalizeId(paper?.id) || normalizeId(paper?._id);
	const attempt =
		(await findLatestCapturedAttemptForPaper(paperId, resolved.purpose, options)) ??
		(await findLatestAttemptForPaper(paperId, resolved.purpose, options));
	const state = resolvePaperPaymentState(paper, attempt);
	const required = options.reviewerInvitation
		? reviewerInvitationRequiresPayment(resolved)
		: actionRequiresPayment(options.action, resolved);

	return {
		required,
		allowed: !required || state === 'captured',
		state: required ? state : ('not_required' as PaperPaymentState),
		policy: resolved.policy,
		purpose: resolved.purpose,
		policyVersion: resolved.policyVersion,
		hubId: resolved.hubId,
		amountCents: amount.amountCents,
		currency: amount.currency,
		attempt
	};
}

export async function getReviewerInvitationPaymentGate(paper: any, options: QueryOptions = {}) {
	return getPaperPaymentGate(paper, { ...options, reviewerInvitation: true });
}

export async function loadPaperPaymentState(paperId: string, user: any) {
	await start_mongo();
	const paper = await loadPaperById(paperId);
	assertUserCanManagePaperPayment(user, paper);
	return getPaperPaymentRequirement(paper);
}

const REUSABLE_INTENT_STATUSES = new Set<Stripe.PaymentIntent.Status>([
	'requires_payment_method',
	'requires_confirmation',
	'requires_action'
]);

const OPEN_ATTEMPT_STATUSES = new Set<PaymentAttemptStatus>([
	'pending',
	'processing',
	'requires_action',
	'failed'
]);

type PaymentIntentResponse = {
	alreadyPaid: boolean;
	paymentIntentId: string | undefined;
	clientSecret: string | null;
	amountCents: number;
	currency: string;
	status: string;
	paymentState: PaperPaymentState;
	attempt: any;
	policy: PaperPaymentPolicy;
	purpose: PaymentAttemptPurpose;
	policyVersion: string;
};

type OpenAttemptResolution =
	| { kind: 'reuse'; attempt: any; paymentIntent: Stripe.PaymentIntent }
	| { kind: 'captured'; attempt: any }
	| null;

/**
 * Looks at the paper's current open attempt. Reusing its PaymentIntent is what
 * stops a page reload or a second browser tab from creating a second charge.
 * Returns the attempt to reuse, a captured attempt, or null when a new
 * PaymentIntent is needed (an outdated open one is cancelled first).
 */
async function resolveOpenAttempt(input: {
	stripe: Stripe;
	paperId: string;
	purpose: PaymentAttemptPurpose;
	amount: { amountCents: number; currency: string };
}): Promise<OpenAttemptResolution> {
	const current = await findCurrentAttemptForPaper(input.paperId, input.purpose);
	if (!current?.providerPaymentIntentId || !OPEN_ATTEMPT_STATUSES.has(current.status)) {
		return null;
	}

	const paymentIntent = await input.stripe.paymentIntents.retrieve(
		String(current.providerPaymentIntentId),
		{ expand: ['latest_charge'] }
	);

	if (paymentIntent.status === 'succeeded') {
		const synced = await syncAttemptFromPaymentIntent({ attempt: current, paymentIntent });
		return { kind: 'captured', attempt: synced };
	}

	if (paymentIntent.status === 'processing') {
		await syncAttemptFromPaymentIntent({ attempt: current, paymentIntent });
		throw new PaymentDomainError(
			'A payment for this paper is already being processed. Please wait for it to finish.',
			409,
			'payment_processing'
		);
	}

	const matchesCurrentPrice =
		paymentIntent.amount === input.amount.amountCents &&
		paymentIntent.currency === input.amount.currency;

	if (
		REUSABLE_INTENT_STATUSES.has(paymentIntent.status) &&
		matchesCurrentPrice &&
		paymentIntent.client_secret
	) {
		const synced = await syncAttemptFromPaymentIntent({ attempt: current, paymentIntent });
		return { kind: 'reuse', attempt: synced, paymentIntent };
	}

	if (REUSABLE_INTENT_STATUSES.has(paymentIntent.status)) {
		// The configured price changed: close the old intent so it can never be paid.
		const cancelled = await input.stripe.paymentIntents.cancel(paymentIntent.id, undefined, {
			idempotencyKey: `paper-payment-supersede:${current.id}`
		});
		await syncAttemptFromPaymentIntent({ attempt: current, paymentIntent: cancelled });
	} else {
		await syncAttemptFromPaymentIntent({ attempt: current, paymentIntent });
	}

	return null;
}

function deterministicAttemptId(seed: string) {
	const hex = crypto.createHash('sha256').update(seed).digest('hex');
	return [
		hex.slice(0, 8),
		hex.slice(8, 12),
		`4${hex.slice(13, 16)}`,
		`a${hex.slice(17, 20)}`,
		hex.slice(20, 32)
	].join('-');
}

function isDuplicateKeyError(error: unknown) {
	return Boolean(error && typeof error === 'object' && (error as { code?: number }).code === 11000);
}

export async function createPaperPaymentIntent(input: {
	paperId: string;
	user: any;
	acceptPaymentPolicy?: boolean;
}): Promise<PaymentIntentResponse> {
	await start_mongo();
	const paper = await loadPaperById(input.paperId);
	assertUserCanManagePaperPayment(input.user, paper);
	const resolved = await resolvePaperPaymentPolicy(paper);
	const paperId = normalizeId(paper.id) || normalizeId(paper._id);

	const alreadyPaidResponse = (attempt: any): PaymentIntentResponse => ({
		alreadyPaid: true,
		paymentIntentId: attempt.providerPaymentIntentId,
		clientSecret: null,
		amountCents: attempt.amountCents,
		currency: attempt.currency,
		status: attempt.providerStatus ?? attempt.status,
		paymentState: 'captured',
		attempt,
		policy: resolved.policy,
		purpose: resolved.purpose,
		policyVersion: resolved.policyVersion
	});

	const capturedAttempt = await findLatestCapturedAttemptForPaper(paperId, resolved.purpose);
	if (capturedAttempt) {
		return alreadyPaidResponse(capturedAttempt);
	}

	assertPaperStatusAllowsPayment(paper, resolved);
	await assertPaymentPolicyAcceptedForCharge({
		paper,
		user: input.user,
		resolved,
		acceptPaymentPolicy: input.acceptPaymentPolicy
	});

	const stripe = ensureStripeConfigured(getStripeClient());
	const amount = getPaperPaymentConfig(resolved.purpose);
	const userId = normalizeId(input.user);

	const open = await resolveOpenAttempt({ stripe, paperId, purpose: resolved.purpose, amount });
	if (open?.kind === 'captured') {
		return alreadyPaidResponse(open.attempt);
	}
	if (open?.kind === 'reuse') {
		if (String(open.attempt.userId) !== userId) {
			throw new PaymentDomainError(
				'Another author has already started the payment for this paper.',
				409,
				'payment_started_by_another_author'
			);
		}
		return {
			alreadyPaid: false,
			paymentIntentId: open.paymentIntent.id,
			clientSecret: open.paymentIntent.client_secret,
			amountCents: open.paymentIntent.amount,
			currency: open.paymentIntent.currency,
			status: open.paymentIntent.status,
			paymentState: resolvePaperPaymentState(paper, open.attempt),
			attempt: open.attempt,
			policy: resolved.policy,
			purpose: resolved.purpose,
			policyVersion: resolved.policyVersion
		};
	}

	// Two concurrent requests compute the same generation, so they share the
	// Stripe idempotency key (one PaymentIntent) and the same attempt id.
	const generation = await PaymentAttempts.countDocuments({ paperId, purpose: resolved.purpose });
	const idempotencySeed = `paper-payment:${paperId}:${resolved.purpose}:${generation}`;
	const attemptId = deterministicAttemptId(idempotencySeed);

	const paymentIntent = await stripe.paymentIntents.create(
		{
			amount: amount.amountCents,
			currency: amount.currency,
			capture_method: 'automatic',
			automatic_payment_methods: { enabled: true },
			metadata: {
				paperId,
				userId,
				hubId: resolved.hubId ?? '',
				purpose: resolved.purpose,
				paymentPolicy: resolved.policy,
				policyVersion: resolved.policyVersion,
				paymentAttemptId: attemptId
			}
		},
		{ idempotencyKey: idempotencySeed }
	);

	const initialStatus = mapStripePaymentIntentStatus(paymentIntent);
	let attempt: any;
	try {
		attempt = await new PaymentAttempts({
			_id: attemptId,
			id: attemptId,
			paperId,
			userId,
			hubId: resolved.hubId,
			purpose: resolved.purpose,
			provider: 'stripe',
			providerPaymentIntentId: paymentIntent.id,
			providerStatus: paymentIntent.status,
			captureMethod: captureMethodFromIntent(paymentIntent),
			amountCents: paymentIntent.amount,
			currency: paymentIntent.currency,
			status: initialStatus,
			isCurrent: true,
			metadata: {
				paymentPolicy: resolved.policy,
				policyVersion: resolved.policyVersion
			},
			statusHistory: [
				{
					status: initialStatus,
					providerStatus: paymentIntent.status,
					message: 'PaymentIntent created.',
					createdAt: new Date()
				}
			]
		}).save();
	} catch (error) {
		if (!isDuplicateKeyError(error)) throw error;
		attempt = await PaymentAttempts.findOne({ id: attemptId });
	}
	await markOtherAttemptsNotCurrent({
		paperId,
		purpose: resolved.purpose,
		exceptAttemptId: attemptId
	});
	attempt = await syncAttemptFromPaymentIntent({ attempt, paymentIntent });

	return {
		alreadyPaid: false,
		paymentIntentId: paymentIntent.id,
		clientSecret: paymentIntent.client_secret,
		amountCents: paymentIntent.amount,
		currency: paymentIntent.currency,
		status: paymentIntent.status,
		paymentState: resolvePaperPaymentState(paper, attempt),
		attempt,
		policy: resolved.policy,
		purpose: resolved.purpose,
		policyVersion: resolved.policyVersion
	};
}

async function getAttemptForPaymentIntent(input: {
	paper: any;
	user: any;
	paymentIntentId?: string;
	resolved: Awaited<ReturnType<typeof resolvePaperPaymentPolicy>>;
}) {
	const paperId = normalizeId(input.paper.id) || normalizeId(input.paper._id);
	if (input.paymentIntentId) {
		const attempt = await PaymentAttempts.findOne({
			provider: 'stripe',
			providerPaymentIntentId: input.paymentIntentId
		});
		if (!attempt) {
			throw new PaymentDomainError(
				'PaymentIntent was not created by SciLedger.',
				404,
				'payment_attempt_not_found'
			);
		}
		if (String(attempt.paperId) !== paperId || String(attempt.purpose) !== input.resolved.purpose) {
			throw new PaymentDomainError(
				'PaymentIntent does not match the current paper payment.',
				403,
				'payment_intent_mismatch'
			);
		}
		if (String(attempt.userId) !== normalizeId(input.user)) {
			throw new PaymentDomainError(
				'PaymentIntent belongs to another user.',
				403,
				'payment_intent_owner_mismatch'
			);
		}
		return attempt;
	}

	const attempt = await findCurrentAttemptForPaper(paperId, input.resolved.purpose);
	if (!attempt) {
		throw new PaymentDomainError(
			'No current payment attempt found for this paper.',
			404,
			'payment_attempt_not_found'
		);
	}
	return attempt;
}

export async function reconcilePaperPayment(input: {
	paperId: string;
	user: any;
	paymentIntentId?: string;
}) {
	await start_mongo();
	const paper = await loadPaperById(input.paperId);
	assertUserCanManagePaperPayment(input.user, paper);
	const resolved = await resolvePaperPaymentPolicy(paper);
	const attempt = await getAttemptForPaymentIntent({
		paper,
		user: input.user,
		paymentIntentId: input.paymentIntentId,
		resolved
	});
	const stripe = ensureStripeConfigured(getStripeClient());
	const paymentIntent = await stripe.paymentIntents.retrieve(
		String(attempt.providerPaymentIntentId),
		{
			expand: ['latest_charge']
		}
	);
	const syncedAttempt = await syncAttemptFromPaymentIntent({ attempt, paymentIntent });
	return {
		paymentIntent,
		attempt: syncedAttempt,
		paymentState: resolvePaperPaymentState(paper, syncedAttempt),
		policy: resolved.policy,
		purpose: resolved.purpose
	};
}

export async function confirmPaperPayment(input: {
	paperId: string;
	user: any;
	paymentIntentId?: string;
	paymentMethodId?: string;
}) {
	await start_mongo();
	const paper = await loadPaperById(input.paperId);
	assertUserCanManagePaperPayment(input.user, paper);
	const resolved = await resolvePaperPaymentPolicy(paper);
	const attempt = await getAttemptForPaymentIntent({
		paper,
		user: input.user,
		paymentIntentId: input.paymentIntentId,
		resolved
	});
	const stripe = ensureStripeConfigured(getStripeClient());
	let paymentIntent = await stripe.paymentIntents.retrieve(
		String(attempt.providerPaymentIntentId),
		{
			expand: ['latest_charge']
		}
	);

	if (
		input.paymentMethodId &&
		(paymentIntent.status === 'requires_payment_method' ||
			paymentIntent.status === 'requires_confirmation')
	) {
		paymentIntent = await stripe.paymentIntents.confirm(
			String(attempt.providerPaymentIntentId),
			{ payment_method: input.paymentMethodId },
			{ idempotencyKey: `paper-payment-confirm:${attempt.id}:${input.paymentMethodId}` }
		);
	}

	const syncedAttempt = await syncAttemptFromPaymentIntent({ attempt, paymentIntent });
	return {
		paymentIntent,
		attempt: syncedAttempt,
		paymentState: resolvePaperPaymentState(paper, syncedAttempt),
		policy: resolved.policy,
		purpose: resolved.purpose
	};
}

const CANCELLABLE_ATTEMPT_STATUSES = new Set<PaymentAttemptStatus>([
	'pending',
	'requires_action',
	'failed'
]);

/**
 * Lets the author abandon a payment that has not been completed. Completed
 * payments are never cancelled here; refunds are issued from Stripe and
 * arrive through the webhook.
 */
export async function cancelPaperPayment(input: { paperId: string; user: any; reason?: string }) {
	await start_mongo();
	const paper = await loadPaperById(input.paperId);
	assertUserCanManagePaperPayment(input.user, paper);
	const resolved = await resolvePaperPaymentPolicy(paper);
	const paperId = normalizeId(paper.id) || normalizeId(paper._id);
	const attempt = await findCurrentAttemptForPaper(paperId, resolved.purpose);
	if (!attempt) {
		throw new PaymentDomainError(
			'No current payment attempt found for this paper.',
			404,
			'payment_attempt_not_found'
		);
	}
	if (!attempt.providerPaymentIntentId) {
		throw new PaymentDomainError(
			'Payment attempt does not have a PaymentIntent.',
			409,
			'payment_intent_missing'
		);
	}
	if (!CANCELLABLE_ATTEMPT_STATUSES.has(attempt.status)) {
		throw new PaymentDomainError(
			'Only payments that have not been completed can be cancelled.',
			409,
			'payment_not_cancellable',
			{ status: attempt.status }
		);
	}

	const stripe = ensureStripeConfigured(getStripeClient());
	const paymentIntent = await stripe.paymentIntents.cancel(
		String(attempt.providerPaymentIntentId),
		{ cancellation_reason: 'requested_by_customer' },
		{ idempotencyKey: `paper-payment-cancel:${attempt.id}` }
	);
	if (input.reason) {
		await PaymentAttempts.updateOne({ id: attempt.id }, { $set: { failureReason: input.reason } });
	}
	const syncedAttempt = await syncAttemptFromPaymentIntent({ attempt, paymentIntent });
	return {
		paymentIntent,
		attempt: syncedAttempt,
		paymentState: resolvePaperPaymentState(paper, syncedAttempt),
		policy: resolved.policy,
		purpose: resolved.purpose
	};
}

export type StripeWebhookRecordResult = {
	processed: boolean;
	reason?: 'attempt_not_found' | 'duplicate_event' | 'payment_intent_missing';
	attempt?: any;
};

/**
 * Records a Stripe event for one of our PaymentIntents exactly once.
 * The event id is claimed atomically before processing and released when
 * processing fails, so Stripe's retry is handled instead of being skipped as
 * a duplicate. The PaymentIntent is re-fetched (with its latest charge) so an
 * out-of-order or partial event payload can never move the local state back.
 */
export async function recordStripePaymentIntentEvent(input: {
	paymentIntentId: string | null | undefined;
	stripeEventId: string;
	eventType: string;
}): Promise<StripeWebhookRecordResult> {
	if (!input.paymentIntentId) return { processed: false, reason: 'payment_intent_missing' };
	await start_mongo();

	const attemptQuery = { provider: 'stripe', providerPaymentIntentId: input.paymentIntentId };
	const claimed: any = await PaymentAttempts.findOneAndUpdate(
		{ ...attemptQuery, stripeEventIds: { $ne: input.stripeEventId } },
		{ $addToSet: { stripeEventIds: input.stripeEventId } },
		{ new: true }
	);

	if (!claimed) {
		const existing = await PaymentAttempts.exists(attemptQuery);
		return existing
			? { processed: false, reason: 'duplicate_event' }
			: { processed: false, reason: 'attempt_not_found' };
	}

	try {
		const stripe = ensureStripeConfigured(getStripeClient());
		const paymentIntent = await stripe.paymentIntents.retrieve(input.paymentIntentId, {
			expand: ['latest_charge']
		});
		const attempt = await syncAttemptFromPaymentIntent({
			attempt: claimed,
			paymentIntent,
			stripeEventId: input.stripeEventId,
			eventType: input.eventType
		});
		return { processed: true, attempt };
	} catch (error) {
		await PaymentAttempts.updateOne(
			{ id: claimed.id },
			{ $pull: { stripeEventIds: input.stripeEventId } }
		);
		throw error;
	}
}

export function paymentIntentIdFromCharge(charge: Stripe.Charge) {
	return typeof charge.payment_intent === 'string'
		? charge.payment_intent
		: (charge.payment_intent?.id ?? null);
}
