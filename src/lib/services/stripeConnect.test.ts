import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$env/dynamic/private', () => ({ env: {} }));

import {
	connectedAccountStatusFromAccount,
	connectedAccountStatusFromV2Account,
	createConnectOnboardingLink,
	createRecipientConnectedAccount,
	getConnectedAccountStatus,
	reviewerPaymentsStatusFields
} from './stripeConnect';

const stripe = {
	accounts: { retrieve: vi.fn() },
	accountLinks: { create: vi.fn() },
	v2: {
		core: {
			accounts: { create: vi.fn(), retrieve: vi.fn() },
			accountLinks: { create: vi.fn() }
		}
	}
};

function v2Account(overrides: Record<string, any> = {}) {
	return {
		id: 'acct_v2',
		applied_configurations: ['recipient'],
		configuration: {
			recipient: {
				applied: true,
				capabilities: {
					stripe_balance: {
						stripe_transfers: { status: 'active', status_details: [] },
						payouts: { status: 'active', status_details: [] }
					}
				}
			}
		},
		requirements: { summary: {} },
		defaults: { currency: 'brl' },
		...overrides
	};
}

const v1Account = {
	id: 'acct_v1',
	details_submitted: true,
	charges_enabled: true,
	payouts_enabled: true,
	capabilities: { transfers: 'active', card_payments: 'active' },
	default_currency: 'brl'
};

beforeEach(() => {
	vi.clearAllMocks();
	vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('connectedAccountStatusFromV2Account', () => {
	it('is ready to be paid once stripe_transfers is active', () => {
		expect(connectedAccountStatusFromV2Account(v2Account() as any)).toEqual({
			accountId: 'acct_v2',
			apiVersion: 'v2',
			detailsSubmitted: true,
			chargesEnabled: false,
			transfersEnabled: true,
			payoutsEnabled: true,
			onboardingComplete: true,
			defaultCurrency: 'brl'
		});
	});

	it('is not ready while transfers are pending or requirements are due', () => {
		const pending = v2Account({
			configuration: {
				recipient: {
					applied: true,
					capabilities: { stripe_balance: { stripe_transfers: { status: 'pending' } } }
				}
			},
			requirements: { summary: { minimum_deadline: { status: 'currently_due' } } }
		});

		expect(connectedAccountStatusFromV2Account(pending as any)).toMatchObject({
			transfersEnabled: false,
			payoutsEnabled: false,
			detailsSubmitted: false,
			onboardingComplete: false
		});
	});
});

describe('connectedAccountStatusFromAccount (legacy v1)', () => {
	it('is ready once the transfers capability is active', () => {
		expect(connectedAccountStatusFromAccount(v1Account as any)).toMatchObject({
			apiVersion: 'v1',
			transfersEnabled: true,
			onboardingComplete: true
		});
		expect(
			connectedAccountStatusFromAccount({
				...v1Account,
				capabilities: { transfers: 'inactive' }
			} as any)
		).toMatchObject({ transfersEnabled: false, onboardingComplete: false });
	});
});

describe('getConnectedAccountStatus', () => {
	it('reads recipients through Accounts v2', async () => {
		stripe.v2.core.accounts.retrieve.mockResolvedValue(v2Account());

		const status = await getConnectedAccountStatus(stripe as any, 'acct_v2');

		expect(stripe.v2.core.accounts.retrieve).toHaveBeenCalledWith('acct_v2', {
			include: ['configuration.recipient', 'requirements', 'defaults']
		});
		expect(status).toMatchObject({ apiVersion: 'v2', onboardingComplete: true });
		expect(stripe.accounts.retrieve).not.toHaveBeenCalled();
	});

	it('keeps legacy v1 accounts working when they have no recipient configuration', async () => {
		stripe.v2.core.accounts.retrieve.mockResolvedValue(
			v2Account({ applied_configurations: ['merchant'] })
		);
		stripe.accounts.retrieve.mockResolvedValue(v1Account);

		const status = await getConnectedAccountStatus(stripe as any, 'acct_v1');

		expect(status).toMatchObject({ apiVersion: 'v1', onboardingComplete: true });
	});

	it('falls back to v1 when v2 cannot read the account yet', async () => {
		stripe.v2.core.accounts.retrieve.mockRejectedValue(new Error('not found'));
		stripe.accounts.retrieve.mockResolvedValue(v1Account);

		const status = await getConnectedAccountStatus(stripe as any, 'acct_v1');

		expect(status.apiVersion).toBe('v1');
	});
});

describe('createRecipientConnectedAccount', () => {
	it('creates a v2 Express recipient in Brazil (with card_payments, required there for transfers)', async () => {
		stripe.v2.core.accounts.create.mockResolvedValue({ id: 'acct_new' });

		await createRecipientConnectedAccount(stripe as any, {
			email: 'ana@example.org',
			displayName: 'Ana Souza',
			reviewerId: 'reviewer-1'
		});

		const [params, options] = stripe.v2.core.accounts.create.mock.calls[0];
		expect(params).toMatchObject({
			contact_email: 'ana@example.org',
			display_name: 'Ana Souza',
			dashboard: 'express',
			identity: { country: 'br' },
			configuration: {
				merchant: { capabilities: { card_payments: { requested: true } } },
				recipient: { capabilities: { stripe_balance: { stripe_transfers: { requested: true } } } }
			},
			defaults: {
				currency: 'brl',
				locales: ['pt-BR'],
				responsibilities: { fees_collector: 'application', losses_collector: 'application' }
			},
			metadata: { reviewerId: 'reviewer-1', platform: 'sciledger' }
		});
		expect(options).toEqual({
			idempotencyKey: 'reviewer-connect-account:reviewer-1:merchant-recipient'
		});
	});
});

describe('createConnectOnboardingLink', () => {
	const urls = { returnUrl: 'https://app/return', refreshUrl: 'https://app/refresh' };

	it('uses Account Links v2 for v2 recipients', async () => {
		stripe.v2.core.accountLinks.create.mockResolvedValue({ url: 'https://connect/v2' });

		const url = await createConnectOnboardingLink(stripe as any, 'acct_v2', {
			...urls,
			apiVersion: 'v2'
		});

		expect(url).toBe('https://connect/v2');
		expect(stripe.v2.core.accountLinks.create).toHaveBeenCalledWith({
			account: 'acct_v2',
			use_case: {
				type: 'account_onboarding',
				account_onboarding: {
					configurations: ['merchant', 'recipient'],
					return_url: 'https://app/return',
					refresh_url: 'https://app/refresh'
				}
			}
		});
		expect(stripe.accountLinks.create).not.toHaveBeenCalled();
	});

	it('keeps Account Links v1 for legacy accounts', async () => {
		stripe.accountLinks.create.mockResolvedValue({ url: 'https://connect/v1' });

		const url = await createConnectOnboardingLink(stripe as any, 'acct_v1', {
			...urls,
			apiVersion: 'v1'
		});

		expect(url).toBe('https://connect/v1');
		expect(stripe.v2.core.accountLinks.create).not.toHaveBeenCalled();
	});
});

describe('reviewerPaymentsStatusFields', () => {
	it('stores transfersEnabled and the onboarding completion time', () => {
		const fields = reviewerPaymentsStatusFields(
			connectedAccountStatusFromV2Account(v2Account() as any),
			null
		);

		expect(fields).toMatchObject({ transfersEnabled: true, onboardingComplete: true });
		expect(fields.onboardingCompletedAt).toBeInstanceOf(Date);
	});
});
