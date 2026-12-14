import { beforeEach, describe, expect, it, vi } from 'vitest';

function query<T>(value: T) {
	const chain: any = {
		sort: () => chain,
		select: () => chain,
		lean: () => chain,
		session: () => chain,
		then: (resolve: (v: T) => unknown, reject?: (e: unknown) => unknown) =>
			Promise.resolve(value).then(resolve, reject)
	};
	return chain;
}

const mocks = vi.hoisted(() => {
	const PaymentAttempts: any = vi.fn(function (this: any, doc: Record<string, unknown>) {
		Object.assign(this, doc);
		this.save = vi.fn(async () => this);
	});
	PaymentAttempts.findOne = vi.fn();
	PaymentAttempts.findOneAndUpdate = vi.fn();
	PaymentAttempts.updateMany = vi.fn(async () => ({}));
	PaymentAttempts.updateOne = vi.fn(async () => ({}));
	PaymentAttempts.countDocuments = vi.fn(async () => 0);
	PaymentAttempts.exists = vi.fn(async () => null);

	return {
		PaymentAttempts,
		Papers: { findOne: vi.fn(), updateOne: vi.fn(async () => ({})) },
		Hubs: { findOne: vi.fn() },
		emitEvent: vi.fn(async () => ({})),
		enforceRefundAfterPayoutPolicy: vi.fn(async () => ({ recorded: false })),
		stripe: {
			paymentIntents: {
				create: vi.fn(),
				retrieve: vi.fn(),
				cancel: vi.fn()
			}
		}
	};
});

vi.mock('$env/dynamic/private', () => ({ env: {} }));
vi.mock('$lib/db/mongooseConnection', () => ({ start_mongo: vi.fn(async () => undefined) }));
vi.mock('$lib/db/models/PaymentAttempt', () => ({ default: mocks.PaymentAttempts }));
vi.mock('$lib/db/models/Paper', () => ({ default: mocks.Papers }));
vi.mock('$lib/db/models/Hub', () => ({ default: mocks.Hubs }));
vi.mock('$lib/services/EventService', () => ({ emitEvent: mocks.emitEvent }));
vi.mock('./stripeClient', () => ({ getStripeClient: () => mocks.stripe }));
vi.mock('./refundPolicyService', () => ({
	enforceRefundAfterPayoutPolicy: mocks.enforceRefundAfterPayoutPolicy
}));

const user = { id: 'user-1' };
const draftPaper = {
	id: 'paper-1',
	title: 'Paper One',
	status: 'draft',
	submittedBy: 'user-1',
	paymentPolicyAcceptance: {
		policyVersion: 'platform-paper-payment-v1',
		acceptedAt: new Date(),
		userId: 'user-1'
	}
};

function openAttempt(overrides: Record<string, unknown> = {}) {
	return {
		id: 'attempt-1',
		paperId: 'paper-1',
		userId: 'user-1',
		purpose: 'standalone_submission',
		providerPaymentIntentId: 'pi_open',
		status: 'pending',
		isCurrent: true,
		...overrides
	};
}

function intent(overrides: Record<string, unknown> = {}) {
	return {
		id: 'pi_open',
		status: 'requires_payment_method',
		amount: 40000,
		currency: 'brl',
		client_secret: 'secret_open',
		capture_method: 'automatic',
		last_payment_error: null,
		latest_charge: null,
		...overrides
	};
}

/** Routes PaymentAttempts.findOne by the shape of the query the service sends. */
function attemptsLookup(options: { captured?: unknown; current?: unknown }) {
	mocks.PaymentAttempts.findOne.mockImplementation((filter: Record<string, unknown>) => {
		if (filter.status === 'captured') return query(options.captured ?? null);
		if (filter.isCurrent) return query(options.current ?? null);
		return query(null);
	});
}

beforeEach(() => {
	vi.clearAllMocks();
	mocks.Papers.findOne.mockImplementation(() => query(structuredClone(draftPaper)));
	mocks.PaymentAttempts.findOneAndUpdate.mockImplementation(
		async (filter: Record<string, unknown>, update: any) => ({
			...openAttempt(),
			id: filter.id ?? 'attempt-1',
			...(update?.$set ?? {})
		})
	);
});

describe('createPaperPaymentIntent', () => {
	it('reuses the open PaymentIntent instead of creating a second charge', async () => {
		attemptsLookup({ current: openAttempt() });
		mocks.stripe.paymentIntents.retrieve.mockResolvedValue(intent());
		const { createPaperPaymentIntent } = await import('./paperPaymentService');

		const result = await createPaperPaymentIntent({ paperId: 'paper-1', user });

		expect(result.clientSecret).toBe('secret_open');
		expect(result.paymentIntentId).toBe('pi_open');
		expect(mocks.stripe.paymentIntents.create).not.toHaveBeenCalled();
	});

	it('creates an automatic-capture PaymentIntent with a deterministic idempotency key', async () => {
		attemptsLookup({});
		mocks.PaymentAttempts.countDocuments.mockResolvedValue(2);
		mocks.stripe.paymentIntents.create.mockResolvedValue(
			intent({ id: 'pi_new', client_secret: 'secret_new' })
		);
		const { createPaperPaymentIntent } = await import('./paperPaymentService');

		const result = await createPaperPaymentIntent({ paperId: 'paper-1', user });

		expect(result.clientSecret).toBe('secret_new');
		const [params, options] = mocks.stripe.paymentIntents.create.mock.calls[0];
		expect(params.capture_method).toBe('automatic');
		expect(params.amount).toBe(40000);
		expect(options).toEqual({ idempotencyKey: 'paper-payment:paper-1:standalone_submission:2' });
	});

	it('cancels an open PaymentIntent whose price no longer matches before creating a new one', async () => {
		attemptsLookup({ current: openAttempt() });
		mocks.stripe.paymentIntents.retrieve.mockResolvedValue(intent({ amount: 10000 }));
		mocks.stripe.paymentIntents.cancel.mockResolvedValue(
			intent({ amount: 10000, status: 'canceled' })
		);
		mocks.stripe.paymentIntents.create.mockResolvedValue(intent({ id: 'pi_new' }));
		const { createPaperPaymentIntent } = await import('./paperPaymentService');

		await createPaperPaymentIntent({ paperId: 'paper-1', user });

		expect(mocks.stripe.paymentIntents.cancel).toHaveBeenCalledWith('pi_open', undefined, {
			idempotencyKey: 'paper-payment-supersede:attempt-1'
		});
		expect(mocks.stripe.paymentIntents.create).toHaveBeenCalledTimes(1);
	});

	it('refuses to start another payment while one is processing', async () => {
		attemptsLookup({ current: openAttempt({ status: 'processing' }) });
		mocks.stripe.paymentIntents.retrieve.mockResolvedValue(intent({ status: 'processing' }));
		const { createPaperPaymentIntent } = await import('./paperPaymentService');

		await expect(createPaperPaymentIntent({ paperId: 'paper-1', user })).rejects.toMatchObject({
			status: 409,
			code: 'payment_processing'
		});
		expect(mocks.stripe.paymentIntents.create).not.toHaveBeenCalled();
	});
});

describe('getPaperPaymentGate', () => {
	it('returns the attempt as a plain object so pages can serialize it', async () => {
		const plainAttempt = openAttempt({ status: 'captured' });
		const lean = vi.fn(() => query(plainAttempt));
		mocks.PaymentAttempts.findOne.mockImplementation(() => ({ sort: () => ({ lean }) }));
		const { getPaperPaymentGate } = await import('./paperPaymentService');

		const gate = await getPaperPaymentGate(structuredClone(draftPaper), {
			action: 'paper.submit'
		});

		expect(lean).toHaveBeenCalled();
		expect(gate.attempt).toBe(plainAttempt);
		expect(gate.allowed).toBe(true);
	});
});

describe('cancelPaperPayment', () => {
	it('does not cancel a payment that was already captured', async () => {
		attemptsLookup({ current: openAttempt({ status: 'captured' }) });
		const { cancelPaperPayment } = await import('./paperPaymentService');

		await expect(cancelPaperPayment({ paperId: 'paper-1', user })).rejects.toMatchObject({
			status: 409,
			code: 'payment_not_cancellable'
		});
		expect(mocks.stripe.paymentIntents.cancel).not.toHaveBeenCalled();
	});
});

describe('recordStripePaymentIntentEvent', () => {
	it('skips an event that was already processed', async () => {
		mocks.PaymentAttempts.findOneAndUpdate.mockResolvedValueOnce(null);
		mocks.PaymentAttempts.exists.mockResolvedValueOnce({ _id: 'attempt-1' });
		const { recordStripePaymentIntentEvent } = await import('./paperPaymentService');

		const result = await recordStripePaymentIntentEvent({
			paymentIntentId: 'pi_open',
			stripeEventId: 'evt_1',
			eventType: 'payment_intent.succeeded'
		});

		expect(result).toEqual({ processed: false, reason: 'duplicate_event' });
		expect(mocks.stripe.paymentIntents.retrieve).not.toHaveBeenCalled();
	});

	it('releases the event claim when processing fails so Stripe can retry it', async () => {
		mocks.PaymentAttempts.findOneAndUpdate.mockResolvedValueOnce(openAttempt());
		mocks.stripe.paymentIntents.retrieve.mockRejectedValue(new Error('Stripe down'));
		const { recordStripePaymentIntentEvent } = await import('./paperPaymentService');

		await expect(
			recordStripePaymentIntentEvent({
				paymentIntentId: 'pi_open',
				stripeEventId: 'evt_2',
				eventType: 'payment_intent.succeeded'
			})
		).rejects.toThrow('Stripe down');
		expect(mocks.PaymentAttempts.updateOne).toHaveBeenCalledWith(
			{ id: 'attempt-1' },
			{ $pull: { stripeEventIds: 'evt_2' } }
		);
	});

	it('syncs from the re-fetched PaymentIntent and notifies the author once it is captured', async () => {
		mocks.PaymentAttempts.findOneAndUpdate.mockResolvedValueOnce(openAttempt());
		mocks.stripe.paymentIntents.retrieve.mockResolvedValue(
			intent({
				status: 'succeeded',
				latest_charge: {
					id: 'ch_1',
					receipt_url: 'https://receipt',
					refunded: false,
					amount_refunded: 0
				}
			})
		);
		const { recordStripePaymentIntentEvent } = await import('./paperPaymentService');

		const result = await recordStripePaymentIntentEvent({
			paymentIntentId: 'pi_open',
			stripeEventId: 'evt_3',
			eventType: 'payment_intent.succeeded'
		});

		expect(result.processed).toBe(true);
		expect(mocks.stripe.paymentIntents.retrieve).toHaveBeenCalledWith('pi_open', {
			expand: ['latest_charge']
		});
		const syncUpdate = mocks.PaymentAttempts.findOneAndUpdate.mock.calls[1][1];
		expect(syncUpdate.$set.status).toBe('captured');
		expect(syncUpdate.$set.receiptUrl).toBe('https://receipt');
		expect(syncUpdate.$addToSet).toEqual({ stripeEventIds: 'evt_3' });
		expect(mocks.PaymentAttempts.updateMany).toHaveBeenCalled();
		expect(mocks.emitEvent).toHaveBeenCalledWith(
			expect.objectContaining({ type: 'payment.captured', recipients: ['user-1'] })
		);
	});

	it('checks the refund policy with the refunded charge', async () => {
		mocks.PaymentAttempts.findOneAndUpdate.mockResolvedValueOnce(openAttempt());
		const refundedCharge = { id: 'ch_1', refunded: true, amount_refunded: 40000 };
		mocks.stripe.paymentIntents.retrieve.mockResolvedValue(
			intent({ status: 'succeeded', latest_charge: refundedCharge })
		);
		const { recordStripePaymentIntentEvent } = await import('./paperPaymentService');

		await recordStripePaymentIntentEvent({
			paymentIntentId: 'pi_open',
			stripeEventId: 'evt_refund',
			eventType: 'charge.refunded'
		});

		expect(mocks.enforceRefundAfterPayoutPolicy).toHaveBeenCalledWith(
			expect.objectContaining({ charge: refundedCharge, stripeEventId: 'evt_refund' })
		);
	});
});
