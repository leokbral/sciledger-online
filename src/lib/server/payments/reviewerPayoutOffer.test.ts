import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	distinct: vi.fn(),
	userFindOne: vi.fn(),
	env: {} as Record<string, string>
}));

vi.mock('$env/dynamic/private', () => ({ env: mocks.env }));
vi.mock('$lib/db/mongooseConnection', () => ({ start_mongo: vi.fn(async () => undefined) }));
vi.mock('$lib/db/models/PaymentAttempt', () => ({ default: { distinct: mocks.distinct } }));
vi.mock('$lib/db/models/User', () => ({ default: { findOne: mocks.userFindOne } }));
vi.mock('./reviewerPayoutService', () => ({ PAYABLE_REVIEW_ROUND: 2 }));

import {
	getReviewerPayoutOffer,
	getReviewerPayoutOffers,
	isPayoutAccountReady
} from './reviewerPayoutOffer';

function userQuery(value: unknown) {
	return { select: () => ({ lean: async () => value }) };
}

beforeEach(() => {
	vi.clearAllMocks();
	delete mocks.env.REVIEWER_PAYOUT_BRL_CENTS;
	mocks.distinct.mockResolvedValue(['paper-paid']);
});

describe('getReviewerPayoutOffers', () => {
	it('offers the configured payout only for papers with a captured payment', async () => {
		mocks.env.REVIEWER_PAYOUT_BRL_CENTS = '9000';

		const offers = await getReviewerPayoutOffers(['paper-paid', 'paper-unpaid', 'paper-paid']);

		expect(mocks.distinct).toHaveBeenCalledWith('paperId', {
			paperId: { $in: ['paper-paid', 'paper-unpaid'] },
			status: 'captured'
		});
		expect(offers.get('paper-paid')).toEqual({
			amountCents: 9000,
			currency: 'brl',
			payableRound: 2
		});
		expect(offers.has('paper-unpaid')).toBe(false);
	});

	it('skips the query when there are no papers', async () => {
		expect((await getReviewerPayoutOffers([])).size).toBe(0);
		expect(mocks.distinct).not.toHaveBeenCalled();
	});

	it('returns null for an unpaid paper', async () => {
		mocks.distinct.mockResolvedValue([]);
		expect(await getReviewerPayoutOffer('paper-unpaid')).toBeNull();
	});
});

describe('isPayoutAccountReady', () => {
	it('is true only once Stripe onboarding is complete', async () => {
		mocks.userFindOne.mockReturnValue(
			userQuery({ reviewerPayments: { onboardingComplete: true } })
		);
		expect(await isPayoutAccountReady('reviewer-1')).toBe(true);

		mocks.userFindOne.mockReturnValue(userQuery({ reviewerPayments: {} }));
		expect(await isPayoutAccountReady('reviewer-1')).toBe(false);

		expect(await isPayoutAccountReady('')).toBe(false);
	});
});
