import { describe, expect, it } from 'vitest';
import { describeReviewerPayoutOffer, formatPayoutAmount } from './reviewerPayoutOffer';

describe('reviewerPayoutOffer', () => {
	it('formats amounts in the payout currency', () => {
		expect(formatPayoutAmount(8000, 'brl')).toBe('R$80.00');
		expect(formatPayoutAmount(1050, 'usd')).toBe('$10.50');
	});

	it('falls back to a plain amount for an unknown currency code', () => {
		expect(formatPayoutAmount(8000, 'zz')).toBe('80.00 ZZ');
	});

	it('says how much and when the reviewer is paid', () => {
		expect(
			describeReviewerPayoutOffer({ amountCents: 8000, currency: 'brl', payableRound: 2 })
		).toBe('You will receive R$80.00 after submitting the final review (round 2).');
	});
});
