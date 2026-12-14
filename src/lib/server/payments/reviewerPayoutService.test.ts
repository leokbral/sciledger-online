import { beforeEach, describe, expect, it, vi } from 'vitest';

function query<T>(value: T) {
	const chain: any = {
		sort: () => chain,
		select: () => chain,
		lean: () => chain,
		then: (resolve: (v: T) => unknown, reject?: (e: unknown) => unknown) =>
			Promise.resolve(value).then(resolve, reject)
	};
	return chain;
}

const mocks = vi.hoisted(() => ({
	Papers: { findOne: vi.fn(), find: vi.fn(), updateOne: vi.fn() },
	Reviews: { findOne: vi.fn() },
	Users: { findOne: vi.fn(), updateOne: vi.fn<any[], Promise<object>>(async () => ({})) },
	PaymentAttempts: { findOne: vi.fn() },
	emitEvent: vi.fn(async () => ({})),
	stripe: {
		accounts: { retrieve: vi.fn() },
		transfers: { create: vi.fn(), list: vi.fn() },
		paymentIntents: { retrieve: vi.fn() },
		v2: { core: { accounts: { retrieve: vi.fn() } } }
	},
	env: {} as Record<string, string>
}));

vi.mock('$env/dynamic/private', () => ({ env: mocks.env }));
vi.mock('$lib/db/mongooseConnection', () => ({ start_mongo: vi.fn(async () => undefined) }));
vi.mock('$lib/db/models/Paper', () => ({ default: mocks.Papers }));
vi.mock('$lib/db/models/Review', () => ({ default: mocks.Reviews }));
vi.mock('$lib/db/models/User', () => ({ default: mocks.Users }));
vi.mock('$lib/db/models/PaymentAttempt', () => ({ default: mocks.PaymentAttempts }));
vi.mock('$lib/services/EventService', () => ({ emitEvent: mocks.emitEvent }));
vi.mock('./stripeClient', () => ({ getStripeClient: () => mocks.stripe }));

function paperWithResponse(response: Record<string, unknown>) {
	return {
		id: 'paper-1',
		title: 'Paper One',
		peer_review: { responses: [{ reviewerId: 'reviewer-1', status: 'completed', ...response }] }
	};
}

const completeAccount = {
	id: 'acct_1',
	details_submitted: true,
	charges_enabled: true,
	payouts_enabled: true,
	capabilities: { transfers: 'active' },
	default_currency: 'brl'
};

/** The same reviewer account read through Accounts v2 (recipient configuration). */
function recipientAccount(transfersStatus: string) {
	return {
		id: 'acct_1',
		applied_configurations: ['recipient'],
		configuration: {
			recipient: {
				applied: true,
				capabilities: {
					stripe_balance: {
						stripe_transfers: { status: transfersStatus },
						payouts: { status: 'active' }
					}
				}
			}
		},
		requirements: { summary: {} },
		defaults: { currency: 'brl' }
	};
}

beforeEach(() => {
	vi.clearAllMocks();
	mocks.Reviews.findOne.mockImplementation(() => query({ id: 'review-2', reviewRound: 2 }));
	mocks.Papers.updateOne.mockResolvedValue({ modifiedCount: 1 });
	mocks.Users.findOne.mockImplementation(() =>
		query({ id: 'reviewer-1', reviewerPayments: { stripeConnectAccountId: 'acct_1' } })
	);
	mocks.stripe.accounts.retrieve.mockResolvedValue(completeAccount);
	mocks.stripe.v2.core.accounts.retrieve.mockResolvedValue(recipientAccount('active'));
	mocks.stripe.transfers.create.mockResolvedValue({ id: 'tr_1' });
	mocks.PaymentAttempts.findOne.mockImplementation(() =>
		query({ paperId: 'paper-1', status: 'captured', providerPaymentIntentId: 'pi_1' })
	);
	mocks.stripe.paymentIntents.retrieve.mockResolvedValue({ id: 'pi_1', latest_charge: 'ch_1' });
});

describe('pendingPayoutDelta', () => {
	it('counts a pending payout only once', async () => {
		const { pendingPayoutDelta } = await import('./reviewerPayoutService');

		expect(
			pendingPayoutDelta({
				previousStatus: 'pending',
				nextStatus: 'pending_connect',
				amountCents: 8000
			})
		).toBe(8000);
		expect(
			pendingPayoutDelta({
				previousStatus: 'pending_connect',
				nextStatus: 'pending_connect',
				amountCents: 8000
			})
		).toBe(0);
		expect(
			pendingPayoutDelta({
				previousStatus: 'failed',
				nextStatus: 'pending_connect',
				amountCents: 8000
			})
		).toBe(0);
		expect(
			pendingPayoutDelta({
				previousStatus: 'pending_connect',
				nextStatus: 'paid',
				amountCents: 8000
			})
		).toBe(-8000);
		expect(
			pendingPayoutDelta({ previousStatus: undefined, nextStatus: 'paid', amountCents: 8000 })
		).toBe(0);
	});
});

describe('processReviewerPayout', () => {
	it('does nothing when another request holds the payout lock', async () => {
		mocks.Papers.findOne.mockImplementation(() =>
			query(paperWithResponse({ payoutStatus: 'pending' }))
		);
		mocks.Papers.updateOne.mockResolvedValueOnce({ modifiedCount: 0 });
		const { processReviewerPayout } = await import('./reviewerPayoutService');

		const outcome = await processReviewerPayout({ paperId: 'paper-1', reviewerId: 'reviewer-1' });

		expect(outcome).toEqual({ status: 'skipped', reason: 'payout_in_progress' });
		expect(mocks.stripe.transfers.create).not.toHaveBeenCalled();
	});

	it('returns the existing transfer when the review was already paid', async () => {
		mocks.Papers.findOne.mockImplementation(() =>
			query(
				paperWithResponse({ payoutStatus: 'paid', payoutTransferId: 'tr_old', payoutAmount: 8000 })
			)
		);
		const { processReviewerPayout } = await import('./reviewerPayoutService');

		const outcome = await processReviewerPayout({ paperId: 'paper-1', reviewerId: 'reviewer-1' });

		expect(outcome).toMatchObject({ status: 'paid', alreadyPaid: true, transferId: 'tr_old' });
		expect(mocks.Papers.updateOne).not.toHaveBeenCalled();
		expect(mocks.stripe.transfers.create).not.toHaveBeenCalled();
	});

	it('pays with an idempotency key and settles the pending amount', async () => {
		mocks.Papers.findOne.mockImplementation(() =>
			query(paperWithResponse({ payoutStatus: 'pending_connect' }))
		);
		const { processReviewerPayout } = await import('./reviewerPayoutService');

		const outcome = await processReviewerPayout({ paperId: 'paper-1', reviewerId: 'reviewer-1' });

		expect(outcome).toMatchObject({ status: 'paid', alreadyPaid: false, transferId: 'tr_1' });
		expect(mocks.stripe.transfers.create.mock.calls[0][1]).toEqual({
			idempotencyKey: 'reviewer-payout:paper-1:reviewer-1:review-2:ch_1'
		});
		const userUpdate = mocks.Users.updateOne.mock.calls[0][1];
		expect(userUpdate.$inc).toEqual({
			'reviewerPayments.pendingPayoutCents': -8000,
			'reviewerPayments.totalEarnedCents': 8000,
			'reviewerPayments.totalPaidOutCents': 8000
		});
		expect(mocks.emitEvent).toHaveBeenCalledWith(
			expect.objectContaining({ type: 'reviewer.payout.paid', recipients: ['reviewer-1'] })
		);
	});

	it('does not grow the pending amount when a pending payout is retried', async () => {
		mocks.Papers.findOne.mockImplementation(() =>
			query(paperWithResponse({ payoutStatus: 'pending_connect' }))
		);
		mocks.stripe.v2.core.accounts.retrieve.mockResolvedValue(recipientAccount('pending'));
		const { processReviewerPayout } = await import('./reviewerPayoutService');

		const outcome = await processReviewerPayout({ paperId: 'paper-1', reviewerId: 'reviewer-1' });

		expect(outcome.status).toBe('pending_connect');
		const userUpdate = mocks.Users.updateOne.mock.calls[0][1];
		expect(userUpdate.$inc).toBeUndefined();
		expect(mocks.stripe.transfers.create).not.toHaveBeenCalled();
	});

	it('reuses a transfer created by a run that crashed before recording it', async () => {
		mocks.Papers.findOne.mockImplementation(() =>
			query(paperWithResponse({ payoutStatus: 'processing', payoutClaimedAt: new Date(0) }))
		);
		mocks.stripe.transfers.list.mockResolvedValue({
			data: [
				{
					id: 'tr_crashed',
					reversed: false,
					metadata: { type: 'reviewer_payout', reviewId: 'review-2', reviewerId: 'reviewer-1' }
				}
			]
		});
		const { processReviewerPayout } = await import('./reviewerPayoutService');

		const outcome = await processReviewerPayout({ paperId: 'paper-1', reviewerId: 'reviewer-1' });

		expect(outcome).toMatchObject({ status: 'paid', transferId: 'tr_crashed' });
		expect(mocks.stripe.transfers.create).not.toHaveBeenCalled();
	});
});

describe('syncConnectedAccountFromStripe', () => {
	it('retries pending payouts once onboarding is complete', async () => {
		mocks.Users.findOne.mockImplementation(() =>
			query({ id: 'reviewer-1', reviewerPayments: { stripeConnectAccountId: 'acct_1' } })
		);
		mocks.Papers.find.mockImplementation(() => query([{ id: 'paper-1' }]));
		mocks.Papers.findOne.mockImplementation(() =>
			query(paperWithResponse({ payoutStatus: 'pending_connect' }))
		);
		const { syncConnectedAccountFromStripe } = await import('./reviewerPayoutService');

		const result = await syncConnectedAccountFromStripe({ id: 'acct_1' } as any);

		expect(result).toEqual({ updated: true, retried: 1 });
		// The event payload is not trusted: the status is re-read with the shared rule.
		expect(mocks.stripe.v2.core.accounts.retrieve).toHaveBeenCalledWith(
			'acct_1',
			expect.anything()
		);
		expect(mocks.stripe.transfers.create).toHaveBeenCalledTimes(1);
	});

	it("funds the transfer from the paper's captured charge (source_transaction)", async () => {
		mocks.Papers.findOne.mockImplementation(() =>
			query(paperWithResponse({ payoutStatus: 'pending' }))
		);
		const { processReviewerPayout } = await import('./reviewerPayoutService');

		await processReviewerPayout({ paperId: 'paper-1', reviewerId: 'reviewer-1' });

		expect(mocks.PaymentAttempts.findOne.mock.calls[0][0]).toMatchObject({
			paperId: 'paper-1',
			status: 'captured'
		});
		expect(mocks.stripe.paymentIntents.retrieve).toHaveBeenCalledWith('pi_1');
		expect(mocks.stripe.transfers.create.mock.calls[0][0]).toMatchObject({
			amount: 8000,
			destination: 'acct_1',
			source_transaction: 'ch_1'
		});
	});

	it('accepts an expanded latest_charge object', async () => {
		mocks.Papers.findOne.mockImplementation(() =>
			query(paperWithResponse({ payoutStatus: 'pending' }))
		);
		mocks.stripe.paymentIntents.retrieve.mockResolvedValue({
			id: 'pi_1',
			latest_charge: { id: 'ch_expanded' }
		});
		const { processReviewerPayout } = await import('./reviewerPayoutService');

		await processReviewerPayout({ paperId: 'paper-1', reviewerId: 'reviewer-1' });

		expect(mocks.stripe.transfers.create.mock.calls[0][0].source_transaction).toBe('ch_expanded');
	});

	it('does not transfer when the paper has no captured payment', async () => {
		mocks.Papers.findOne.mockImplementation(() =>
			query(paperWithResponse({ payoutStatus: 'pending' }))
		);
		mocks.PaymentAttempts.findOne.mockImplementation(() => query(null));
		const { processReviewerPayout, NO_PAPER_PAYMENT_REASON } = await import(
			'./reviewerPayoutService'
		);

		const outcome = await processReviewerPayout({ paperId: 'paper-1', reviewerId: 'reviewer-1' });

		expect(outcome).toEqual({ status: 'failed', reason: NO_PAPER_PAYMENT_REASON });
		expect(mocks.stripe.transfers.create).not.toHaveBeenCalled();
		const paperUpdate = JSON.stringify(mocks.Papers.updateOne.mock.calls.at(-1));
		expect(paperUpdate).toContain('failed');
	});
});

describe('listRetryablePayoutsForReviewer', () => {
	it("lists the reviewer's failed and waiting payouts with their reason", async () => {
		mocks.Papers.find.mockImplementation(() =>
			query([
				{
					id: 'paper-1',
					title: 'Paper One',
					peer_review: {
						responses: [
							{ reviewerId: 'other', payoutStatus: 'failed' },
							{
								reviewerId: 'reviewer-1',
								payoutStatus: 'failed',
								payoutFailureReason: 'Insufficient funds'
							}
						]
					}
				},
				{
					id: 'paper-2',
					title: 'Paper Two',
					peer_review: {
						responses: [{ reviewerId: 'reviewer-1', payoutStatus: 'pending_connect' }]
					}
				}
			])
		);
		const { listRetryablePayoutsForReviewer } = await import('./reviewerPayoutService');

		const payouts = await listRetryablePayoutsForReviewer('reviewer-1');

		expect(mocks.Papers.find.mock.calls[0][0]).toEqual({
			'peer_review.responses': {
				$elemMatch: {
					reviewerId: 'reviewer-1',
					payoutStatus: { $in: ['pending_connect', 'failed'] }
				}
			}
		});
		expect(payouts).toEqual([
			{
				paperId: 'paper-1',
				paperTitle: 'Paper One',
				payoutStatus: 'failed',
				failureReason: 'Insufficient funds'
			},
			{
				paperId: 'paper-2',
				paperTitle: 'Paper Two',
				payoutStatus: 'pending_connect',
				failureReason: null
			}
		]);
	});

	it('returns nothing without a reviewer id', async () => {
		const { listRetryablePayoutsForReviewer } = await import('./reviewerPayoutService');

		expect(await listRetryablePayoutsForReviewer('')).toEqual([]);
		expect(mocks.Papers.find).not.toHaveBeenCalled();
	});
});

describe('syncConnectedAccountFromStripe — not ready', () => {
	it('does not retry payouts while transfers are not active yet', async () => {
		mocks.Users.findOne.mockImplementation(() =>
			query({ id: 'reviewer-1', reviewerPayments: { stripeConnectAccountId: 'acct_1' } })
		);
		mocks.stripe.v2.core.accounts.retrieve.mockResolvedValue(recipientAccount('pending'));
		const { syncConnectedAccountFromStripe } = await import('./reviewerPayoutService');

		const result = await syncConnectedAccountFromStripe({ id: 'acct_1' } as any);

		expect(result).toEqual({ updated: true, retried: 0 });
		const update = mocks.Users.updateOne.mock.calls[0][1].$set;
		expect(update['reviewerPayments.transfersEnabled']).toBe(false);
		expect(update['reviewerPayments.onboardingComplete']).toBe(false);
		expect(mocks.stripe.transfers.create).not.toHaveBeenCalled();
	});
});
