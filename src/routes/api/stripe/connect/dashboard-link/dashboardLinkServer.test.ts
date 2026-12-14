import { beforeEach, describe, expect, it, vi } from 'vitest';
import Stripe from 'stripe';

const mocks = vi.hoisted(() => ({
	createLoginLink: vi.fn(),
	lean: vi.fn()
}));

vi.mock('$env/dynamic/private', () => ({ env: {} }));
vi.mock('$lib/db/mongooseConnection', () => ({ start_mongo: vi.fn() }));
vi.mock('$lib/db/models/User', () => ({
	default: { findOne: () => ({ lean: mocks.lean }) }
}));
vi.mock('$lib/server/payments/stripeClient', () => ({
	getStripeClient: () => ({ accounts: { createLoginLink: mocks.createLoginLink } })
}));

import { POST } from './+server';

const event = { locals: { user: { id: 'reviewer-1' } } } as Parameters<typeof POST>[0];

describe('Stripe dashboard link', () => {
	beforeEach(() => {
		vi.resetAllMocks();
		mocks.lean.mockResolvedValue({ reviewerPayments: { stripeConnectAccountId: 'acct_123' } });
	});

	it('returns the login URL with a bounded interactive request', async () => {
		mocks.createLoginLink.mockResolvedValue({ url: 'https://connect.stripe.com/example' });
		const response = await POST(event);
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({
			success: true,
			dashboardUrl: 'https://connect.stripe.com/example'
		});
		expect(mocks.createLoginLink).toHaveBeenCalledWith('acct_123', {
			timeout: 15_000,
			maxNetworkRetries: 0
		});
	});

	it('tells the client to resume onboarding when Stripe requires it', async () => {
		mocks.createLoginLink.mockRejectedValue(
			new Stripe.errors.StripeInvalidRequestError({
				type: 'invalid_request_error',
				message: 'Cannot create a login link for an account that has not completed onboarding.'
			})
		);
		const response = await POST(event);
		expect(response.status).toBe(409);
		expect(await response.json()).toMatchObject({ code: 'onboarding_required' });
	});

	it('returns a retryable service error for connection failures', async () => {
		mocks.createLoginLink.mockRejectedValue(
			new Stripe.errors.StripeConnectionError({
				type: 'api_error',
				message: 'Request aborted due to timeout being reached (15000ms)'
			})
		);
		const response = await POST(event);
		expect(response.status).toBe(503);
		expect((await response.json()).error).toContain('try opening the dashboard again');
	});

	it('does not treat unrelated invalid requests as missing onboarding', async () => {
		mocks.createLoginLink.mockRejectedValue(
			new Stripe.errors.StripeInvalidRequestError({
				type: 'invalid_request_error',
				message: 'No such account'
			})
		);
		const response = await POST(event);
		expect(response.status).toBe(500);
		expect((await response.json()).code).toBeUndefined();
	});
});
