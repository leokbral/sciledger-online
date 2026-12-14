/**
 * What a reviewer is paid for reviewing a paper, shown before they accept.
 * Shared by the invitation screens, notifications and emails.
 */
export type ReviewerPayoutOffer = {
	amountCents: number;
	currency: string;
	/** The review round whose submission is paid (the final review). */
	payableRound: number;
};

export function formatPayoutAmount(amountCents: number, currency: string): string {
	try {
		return new Intl.NumberFormat('en-US', {
			style: 'currency',
			currency: currency.toUpperCase()
		}).format(amountCents / 100);
	} catch {
		return `${(amountCents / 100).toFixed(2)} ${currency.toUpperCase()}`;
	}
}

export function describeReviewerPayoutOffer(offer: ReviewerPayoutOffer): string {
	return `You will receive ${formatPayoutAmount(offer.amountCents, offer.currency)} after submitting the final review (round ${offer.payableRound}).`;
}

export const CONNECT_STRIPE_TO_RECEIVE_MESSAGE =
	'Connect your Stripe account in Settings → Payments to receive it.';
