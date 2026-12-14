import type Stripe from 'stripe';
import { env } from '$env/dynamic/private';

export type ConnectedAccountStatus = {
	accountId: string;
	/** Which Accounts API the status was read from (v1 = legacy Express accounts). */
	apiVersion: 'v1' | 'v2';
	detailsSubmitted: boolean;
	/** v1 accounts only; recipients created with Accounts v2 do not take card payments. */
	chargesEnabled: boolean;
	/** The account can receive transfers from the platform (the reviewer payout). */
	transfersEnabled: boolean;
	payoutsEnabled: boolean;
	/** Ready to be paid: the same rule for the settings page, the payout service and the webhook. */
	onboardingComplete: boolean;
	defaultCurrency: string;
};

/** Collected by the Express onboarding: the platform owns pricing and negative balances. */
const RECIPIENT_RESPONSIBILITIES = {
	fees_collector: 'application',
	losses_collector: 'application'
} as const;

const RECIPIENT_ACCOUNT_INCLUDE: Stripe.V2.Core.AccountRetrieveParams.Include[] = [
	'configuration.recipient',
	'requirements',
	'defaults'
];

export function getReviewerPayoutAmountCents(): number {
	const rawValue = env.REVIEWER_PAYOUT_BRL_CENTS;
	const parsed = rawValue ? Number.parseInt(rawValue, 10) : Number.NaN;
	if (Number.isFinite(parsed) && parsed > 0) {
		return parsed;
	}
	return 8000;
}

export function getReviewerPayoutCurrency(): string {
	const normalized = String(env.REVIEWER_PAYOUT_CURRENCY ?? '')
		.trim()
		.toLowerCase();
	return /^[a-z]{3}$/.test(normalized) ? normalized : 'brl';
}

/**
 * The single rule for whether a reviewer can be paid. Reads the account
 * through Accounts v2; accounts without the recipient configuration (legacy
 * v1 Express accounts, or a v1 account Stripe has not exposed to v2 yet) are
 * read through v1.
 */
export async function getConnectedAccountStatus(
	stripe: Stripe,
	accountId: string
): Promise<ConnectedAccountStatus> {
	try {
		const account = await stripe.v2.core.accounts.retrieve(accountId, {
			include: RECIPIENT_ACCOUNT_INCLUDE
		});
		if (account.applied_configurations?.includes('recipient')) {
			return connectedAccountStatusFromV2Account(account);
		}
	} catch (error) {
		// A v1 account can take a few minutes to become readable through v2.
		console.warn(`Reading ${accountId} through Accounts v2 failed; using v1.`, error);
	}
	return connectedAccountStatusFromAccount(await stripe.accounts.retrieve(accountId));
}

export function connectedAccountStatusFromV2Account(
	account: Stripe.V2.Core.Account
): ConnectedAccountStatus {
	const balance = account.configuration?.recipient?.capabilities?.stripe_balance;
	const transfersEnabled = balance?.stripe_transfers?.status === 'active';
	const payoutsEnabled = balance?.payouts?.status === 'active';
	const dueNow = account.requirements?.summary?.minimum_deadline?.status;
	const detailsSubmitted = dueNow !== 'currently_due' && dueNow !== 'past_due';

	return {
		accountId: account.id,
		apiVersion: 'v2',
		detailsSubmitted,
		chargesEnabled: false,
		transfersEnabled,
		payoutsEnabled,
		onboardingComplete: transfersEnabled,
		defaultCurrency: account.defaults?.currency ?? 'brl'
	};
}

/**
 * Configurations of a reviewer account. Stripe only grants
 * `stripe_balance.stripe_transfers` to Brazilian accounts that also request
 * the merchant `card_payments` capability, so both are requested and onboarded.
 */
const REVIEWER_ACCOUNT_CONFIGURATIONS = ['merchant', 'recipient'] as const;

/**
 * Bump when the account creation parameters change: Stripe refuses an
 * idempotency key reused with different parameters.
 */
const REVIEWER_ACCOUNT_SHAPE = 'merchant-recipient';

/**
 * Creates a reviewer's connected account with Accounts v2: a recipient of
 * platform transfers (separate charges and transfers) with the Express
 * Dashboard. The idempotency key stops a double click from creating two.
 */
export async function createRecipientConnectedAccount(
	stripe: Stripe,
	input: {
		email: string;
		displayName?: string;
		reviewerId: string;
	}
): Promise<Stripe.V2.Core.Account> {
	return stripe.v2.core.accounts.create(
		{
			contact_email: input.email,
			...(input.displayName ? { display_name: input.displayName } : {}),
			dashboard: 'express',
			identity: { country: 'br' },
			configuration: {
				merchant: {
					capabilities: { card_payments: { requested: true } }
				},
				recipient: {
					capabilities: { stripe_balance: { stripe_transfers: { requested: true } } }
				}
			},
			defaults: {
				currency: 'brl',
				locales: ['pt-BR'],
				responsibilities: RECIPIENT_RESPONSIBILITIES
			},
			metadata: {
				reviewerId: input.reviewerId,
				platform: 'sciledger'
			},
			include: RECIPIENT_ACCOUNT_INCLUDE
		},
		{ idempotencyKey: `reviewer-connect-account:${input.reviewerId}:${REVIEWER_ACCOUNT_SHAPE}` }
	);
}

/**
 * Onboarding link for the reviewer's account: Account Links v2 for v2
 * recipients, v1 for legacy Express accounts.
 */
export async function createConnectOnboardingLink(
	stripe: Stripe,
	accountId: string,
	input: {
		returnUrl: string;
		refreshUrl: string;
		apiVersion: 'v1' | 'v2';
	}
): Promise<string> {
	if (input.apiVersion === 'v2') {
		const accountLink = await stripe.v2.core.accountLinks.create({
			account: accountId,
			use_case: {
				type: 'account_onboarding',
				account_onboarding: {
					configurations: [...REVIEWER_ACCOUNT_CONFIGURATIONS],
					return_url: input.returnUrl,
					refresh_url: input.refreshUrl
				}
			}
		});
		return accountLink.url;
	}

	const accountLink = await stripe.accountLinks.create({
		account: accountId,
		return_url: input.returnUrl,
		refresh_url: input.refreshUrl,
		type: 'account_onboarding'
	});
	return accountLink.url;
}

export async function createConnectDashboardLink(
	stripe: Stripe,
	accountId: string
): Promise<string> {
	// This interactive request should fail promptly so the reviewer can retry.
	// Keep these limits local: payment and payout requests have different retry needs.
	const loginLink = await stripe.accounts.createLoginLink(accountId, {
		timeout: 15_000,
		maxNetworkRetries: 0
	});
	return loginLink.url;
}

export async function createReviewerTransfer(
	stripe: Stripe,
	input: {
		amount: number;
		currency?: string;
		destinationAccountId: string;
		paperId: string;
		reviewerId: string;
		reviewId: string;
		reviewRound: number;
		/** Charge that funds the transfer (required by Stripe for Brazil). */
		sourceChargeId: string;
		idempotencyKey: string;
	}
): Promise<Stripe.Transfer> {
	return stripe.transfers.create(
		{
			amount: input.amount,
			currency: input.currency ?? getReviewerPayoutCurrency(),
			destination: input.destinationAccountId,
			source_transaction: input.sourceChargeId,
			metadata: {
				paperId: input.paperId,
				reviewerId: input.reviewerId,
				reviewId: input.reviewId,
				reviewRound: String(input.reviewRound),
				type: 'reviewer_payout'
			}
		},
		{ idempotencyKey: input.idempotencyKey }
	);
}

/**
 * Fields of User.reviewerPayments that mirror the Stripe Connect account
 * status. Shared by the status route, the payout service and the webhook so
 * the same rule decides when onboarding counts as complete.
 */
export function reviewerPaymentsStatusFields(
	status: ConnectedAccountStatus,
	existing: { onboardingCompletedAt?: Date | null } | null | undefined
) {
	return {
		onboardingComplete: status.onboardingComplete,
		detailsSubmitted: status.detailsSubmitted,
		chargesEnabled: status.chargesEnabled,
		transfersEnabled: status.transfersEnabled,
		payoutsEnabled: status.payoutsEnabled,
		defaultCurrency: status.defaultCurrency,
		onboardingCompletedAt: status.onboardingComplete
			? (existing?.onboardingCompletedAt ?? new Date())
			: (existing?.onboardingCompletedAt ?? undefined)
	};
}

/** Legacy v1 Express accounts: ready once the transfers capability is active. */
export function connectedAccountStatusFromAccount(account: Stripe.Account): ConnectedAccountStatus {
	const detailsSubmitted = !!account.details_submitted;
	const chargesEnabled = !!account.charges_enabled;
	const payoutsEnabled = !!account.payouts_enabled;
	const transfersEnabled = account.capabilities?.transfers === 'active';

	return {
		accountId: account.id,
		apiVersion: 'v1',
		detailsSubmitted,
		chargesEnabled,
		transfersEnabled,
		payoutsEnabled,
		onboardingComplete: transfersEnabled,
		defaultCurrency: account.default_currency ?? 'brl'
	};
}
