import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	env: {
		STRIPE_WEBHOOK_SECRET: 'whsec_platform',
		STRIPE_CONNECT_WEBHOOK_SECRET: 'whsec_connect'
	} as Record<string, string>,
	constructEvent: vi.fn(),
	recordStripePaymentIntentEvent: vi.fn(async () => ({ processed: true })),
	syncConnectedAccountFromStripe: vi.fn(async () => ({ updated: true, retried: 0 }))
}));

vi.mock('$env/dynamic/private', () => ({ env: mocks.env }));
vi.mock('$lib/server/payments/stripeClient', () => ({
	getStripeClient: () => ({ webhooks: { constructEvent: mocks.constructEvent } })
}));
vi.mock('$lib/server/payments/paperPaymentService', () => ({
	recordStripePaymentIntentEvent: mocks.recordStripePaymentIntentEvent,
	paymentIntentIdFromCharge: (charge: any) => charge.payment_intent
}));
vi.mock('$lib/server/payments/reviewerPayoutService', () => ({
	syncConnectedAccountFromStripe: mocks.syncConnectedAccountFromStripe
}));

function webhookRequest() {
	return {
		request: new Request('http://localhost/api/stripe/webhook', {
			method: 'POST',
			headers: { 'stripe-signature': 'sig' },
			body: '{}'
		})
	} as any;
}

beforeEach(() => {
	vi.clearAllMocks();
});

describe('POST /api/stripe/webhook', () => {
	it('rejects events whose signature matches no configured secret', async () => {
		mocks.constructEvent.mockImplementation(() => {
			throw new Error('bad signature');
		});
		const { POST } = await import('./+server');

		const response = await POST(webhookRequest());

		expect(response.status).toBe(400);
		expect(mocks.constructEvent).toHaveBeenCalledTimes(2);
	});

	it('accepts Connect events signed with the Connect secret', async () => {
		mocks.constructEvent.mockImplementation((_body, _sig, secret: string) => {
			if (secret !== 'whsec_connect') throw new Error('wrong secret');
			return { id: 'evt_acct', type: 'account.updated', data: { object: { id: 'acct_1' } } };
		});
		const { POST } = await import('./+server');

		const response = await POST(webhookRequest());

		expect(response.status).toBe(200);
		expect(mocks.syncConnectedAccountFromStripe).toHaveBeenCalledWith({ id: 'acct_1' });
	});

	it('routes refunds through the PaymentIntent of the charge', async () => {
		mocks.constructEvent.mockReturnValue({
			id: 'evt_refund',
			type: 'charge.refunded',
			data: { object: { object: 'charge', payment_intent: 'pi_1' } }
		});
		const { POST } = await import('./+server');

		await POST(webhookRequest());

		expect(mocks.recordStripePaymentIntentEvent).toHaveBeenCalledWith({
			paymentIntentId: 'pi_1',
			stripeEventId: 'evt_refund',
			eventType: 'charge.refunded'
		});
	});

	it('answers 500 when processing fails so Stripe retries the event', async () => {
		mocks.constructEvent.mockReturnValue({
			id: 'evt_pi',
			type: 'payment_intent.succeeded',
			data: { object: { id: 'pi_1' } }
		});
		mocks.recordStripePaymentIntentEvent.mockRejectedValueOnce(new Error('db down'));
		const { POST } = await import('./+server');

		const response = await POST(webhookRequest());

		expect(response.status).toBe(500);
	});
});
