import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	userDoc: null as any,
	current: null as any,
	findOneAndUpdate: vi.fn(),
	updateOne: vi.fn(async () => ({})),
	hasReviewerCapability: vi.fn(),
	createRecipientConnectedAccount: vi.fn(),
	getConnectedAccountStatus: vi.fn(),
	createConnectOnboardingLink: vi.fn()
}));

function chain(value: () => unknown) {
	const query: any = { select: () => query, lean: async () => value() };
	return query;
}

vi.mock('$env/dynamic/private', () => ({ env: { SITE_URL: 'https://sciledger.test' } }));
vi.mock('$lib/db/mongooseConnection', () => ({ start_mongo: vi.fn(async () => undefined) }));
vi.mock('$lib/db/models/User', () => ({
	default: {
		findOne: vi.fn(() => chain(() => mocks.current ?? mocks.userDoc)),
		findOneAndUpdate: (...args: unknown[]) => chain(() => mocks.findOneAndUpdate(...args)),
		updateOne: mocks.updateOne
	}
}));
vi.mock('$lib/server/payments/stripeClient', () => ({ getStripeClient: () => ({}) }));
vi.mock('$lib/server/authorization/reviewerCapability', () => ({
	hasReviewerCapability: mocks.hasReviewerCapability
}));
vi.mock('$lib/services/stripeConnect', async (importOriginal) => {
	const actual = await importOriginal<typeof import('$lib/services/stripeConnect')>();
	return {
		...actual,
		createRecipientConnectedAccount: mocks.createRecipientConnectedAccount,
		getConnectedAccountStatus: mocks.getConnectedAccountStatus,
		createConnectOnboardingLink: mocks.createConnectOnboardingLink
	};
});

import { POST } from './+server';

const REVIEWER = { id: 'reviewer-1' };
const v2Status = {
	accountId: 'acct_new',
	apiVersion: 'v2',
	detailsSubmitted: false,
	chargesEnabled: false,
	transfersEnabled: false,
	payoutsEnabled: false,
	onboardingComplete: false,
	defaultCurrency: 'brl'
};

function call(user: unknown = REVIEWER) {
	return POST({
		locals: { user },
		url: new URL('https://sciledger.test/api/stripe/connect/onboarding-link')
	} as any);
}

beforeEach(() => {
	vi.clearAllMocks();
	vi.spyOn(console, 'error').mockImplementation(() => {});
	mocks.current = null;
	mocks.userDoc = {
		id: 'reviewer-1',
		email: 'ana@example.org',
		firstName: 'Ana',
		lastName: 'Souza',
		reviewerPayments: {}
	};
	mocks.hasReviewerCapability.mockResolvedValue(true);
	mocks.createRecipientConnectedAccount.mockResolvedValue({ id: 'acct_new' });
	mocks.findOneAndUpdate.mockReturnValue({ id: 'reviewer-1' });
	mocks.getConnectedAccountStatus.mockResolvedValue(v2Status);
	mocks.createConnectOnboardingLink.mockResolvedValue('https://connect.stripe.test/onboarding');
});

describe('POST /api/stripe/connect/onboarding-link', () => {
	it('creates a v2 recipient and stores its id before asking for the onboarding link', async () => {
		const order: string[] = [];
		mocks.findOneAndUpdate.mockImplementation(() => {
			order.push('store');
			return { id: 'reviewer-1' };
		});
		mocks.createConnectOnboardingLink.mockImplementation(async () => {
			order.push('link');
			return 'https://connect.stripe.test/onboarding';
		});

		const response = await call();

		expect(response.status).toBe(200);
		expect(mocks.createRecipientConnectedAccount).toHaveBeenCalledWith(expect.anything(), {
			email: 'ana@example.org',
			displayName: 'Ana Souza',
			reviewerId: 'reviewer-1'
		});
		expect(order).toEqual(['store', 'link']);
		const [filter, update] = mocks.findOneAndUpdate.mock.calls[0];
		expect(filter.id).toBe('reviewer-1');
		expect(update.$set['reviewerPayments.stripeConnectAccountId']).toBe('acct_new');
		expect(mocks.createConnectOnboardingLink).toHaveBeenCalledWith(expect.anything(), 'acct_new', {
			returnUrl: 'https://sciledger.test/settings/payments?connect=return',
			refreshUrl: 'https://sciledger.test/settings/payments?connect=refresh',
			apiVersion: 'v2'
		});
	});

	it('keeps the stored account when the onboarding link fails, so a retry reuses it', async () => {
		mocks.createConnectOnboardingLink.mockRejectedValue(new Error('Stripe is down'));

		const response = await call();

		expect(response.status).toBe(500);
		expect(mocks.findOneAndUpdate).toHaveBeenCalledTimes(1);

		mocks.userDoc.reviewerPayments = { stripeConnectAccountId: 'acct_new' };
		mocks.createConnectOnboardingLink.mockResolvedValue('https://connect.stripe.test/onboarding');
		await call();

		expect(mocks.createRecipientConnectedAccount).toHaveBeenCalledTimes(1);
	});

	it('keeps the account another request stored first', async () => {
		mocks.findOneAndUpdate.mockReturnValue(null);
		mocks.current = { reviewerPayments: { stripeConnectAccountId: 'acct_first' } };

		const response = await call();

		expect(await response.json()).toMatchObject({ accountId: 'acct_first' });
	});

	it('reuses an existing legacy v1 account with a v1 link', async () => {
		mocks.userDoc.reviewerPayments = { stripeConnectAccountId: 'acct_legacy' };
		mocks.getConnectedAccountStatus.mockResolvedValue({
			...v2Status,
			accountId: 'acct_legacy',
			apiVersion: 'v1'
		});

		await call();

		expect(mocks.createRecipientConnectedAccount).not.toHaveBeenCalled();
		expect(mocks.createConnectOnboardingLink.mock.calls[0][2].apiVersion).toBe('v1');
	});

	it('explains in English when Connect is not available', async () => {
		mocks.createRecipientConnectedAccount.mockRejectedValue(
			new Error("You can only create new accounts if you've signed up for Connect")
		);

		const response = await call();

		expect(response.status).toBe(400);
		expect(await response.json()).toEqual({
			error: 'Reviewer payouts are temporarily unavailable. Please try again later.',
			code: 'connect_unavailable'
		});
	});

	it('only lets reviewers connect an account', async () => {
		mocks.hasReviewerCapability.mockResolvedValue(false);

		expect((await call()).status).toBe(403);
		expect((await call(null)).status).toBe(401);
		expect(mocks.createRecipientConnectedAccount).not.toHaveBeenCalled();
	});
});
