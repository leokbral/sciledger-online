import type Stripe from 'stripe';
import { env } from '$env/dynamic/private';

export type ConnectedAccountStatus = {
	accountId: string;
	detailsSubmitted: boolean;
	chargesEnabled: boolean;
	payoutsEnabled: boolean;
	onboardingComplete: boolean;
	defaultCurrency: string;
};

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

export async function getConnectedAccountStatus(
	stripe: Stripe,
	accountId: string
): Promise<ConnectedAccountStatus> {
	const account = await stripe.accounts.retrieve(accountId);
	return connectedAccountStatusFromAccount(account);
}

export async function createExpressConnectedAccount(
	stripe: Stripe,
	input: {
		email: string;
		country?: string;
		reviewerId: string;
	}
): Promise<Stripe.Account> {
	return stripe.accounts.create({
		type: 'express',
		country: input.country ?? 'BR',
		email: input.email,
		capabilities: {
			card_payments: { requested: true },
			transfers: { requested: true }
		},
		metadata: {
			reviewerId: input.reviewerId,
			platform: 'sciledger'
		}
	});
}

export async function createConnectOnboardingLink(
	stripe: Stripe,
	accountId: string,
	input: {
		returnUrl: string;
		refreshUrl: string;
	}
): Promise<string> {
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
		payoutsEnabled: status.payoutsEnabled,
		defaultCurrency: status.defaultCurrency,
		onboardingCompletedAt: status.onboardingComplete
			? (existing?.onboardingCompletedAt ?? new Date())
			: (existing?.onboardingCompletedAt ?? undefined)
	};
}

export function connectedAccountStatusFromAccount(account: Stripe.Account): ConnectedAccountStatus {
	const detailsSubmitted = !!account.details_submitted;
	const chargesEnabled = !!account.charges_enabled;
	const payoutsEnabled = !!account.payouts_enabled;

	return {
		accountId: account.id,
		detailsSubmitted,
		chargesEnabled,
		payoutsEnabled,
		onboardingComplete: detailsSubmitted && chargesEnabled && payoutsEnabled,
		defaultCurrency: account.default_currency ?? 'brl'
	};
}
