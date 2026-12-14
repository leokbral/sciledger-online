import PaymentAttempts from '$lib/db/models/PaymentAttempt';
import Users from '$lib/db/models/User';
import { start_mongo } from '$lib/db/mongooseConnection';
import type { ReviewerPayoutOffer } from '$lib/helpers/reviewerPayoutOffer';
import {
	getReviewerPayoutAmountCents,
	getReviewerPayoutCurrency
} from '$lib/services/stripeConnect';
import { PAYABLE_REVIEW_ROUND } from './reviewerPayoutService';

/**
 * Payout offers for the given papers. Only papers with a captured payment get
 * one: that payment is what funds the reviewer payouts (see
 * resolvePayoutSourceChargeId), so an unpaid paper pays no reviewer.
 */
export async function getReviewerPayoutOffers(
	paperIds: string[]
): Promise<Map<string, ReviewerPayoutOffer>> {
	const ids = [...new Set(paperIds.filter(Boolean).map(String))];
	const offers = new Map<string, ReviewerPayoutOffer>();
	if (ids.length === 0) return offers;

	await start_mongo();
	const fundedPaperIds = (await PaymentAttempts.distinct('paperId', {
		paperId: { $in: ids },
		status: 'captured'
	})) as string[];

	const offer: ReviewerPayoutOffer = {
		amountCents: getReviewerPayoutAmountCents(),
		currency: getReviewerPayoutCurrency(),
		payableRound: PAYABLE_REVIEW_ROUND
	};
	for (const paperId of fundedPaperIds) offers.set(String(paperId), offer);
	return offers;
}

export async function getReviewerPayoutOffer(paperId: string): Promise<ReviewerPayoutOffer | null> {
	return (await getReviewerPayoutOffers([paperId])).get(String(paperId)) ?? null;
}

/** Whether the user can already receive payouts (Stripe Connect onboarding complete). */
export async function isPayoutAccountReady(userId: string): Promise<boolean> {
	if (!userId) return false;
	await start_mongo();
	const user: any = await Users.findOne({ id: String(userId) })
		.select('reviewerPayments.onboardingComplete')
		.lean();
	return user?.reviewerPayments?.onboardingComplete === true;
}
