import { describe, expect, it } from 'vitest';
import {
	DEFAULT_MIN_ACCEPTED_REVIEWERS,
	countAcceptedReviewers,
	hasEnoughAcceptedReviewers,
	parseMinAcceptedReviewers
} from './reviewerRequirements';

const paper = (...statuses: string[]) => ({
	peer_review: { responses: statuses.map((status) => ({ status })) }
});

describe('reviewerRequirements', () => {
	it('counts accepted and completed responses only', () => {
		expect(countAcceptedReviewers(paper('accepted', 'completed', 'pending', 'declined'))).toBe(2);
		expect(countAcceptedReviewers(null)).toBe(0);
		expect(countAcceptedReviewers({})).toBe(0);
	});

	it('compares the count with the minimum', () => {
		expect(hasEnoughAcceptedReviewers(paper('accepted'), 1)).toBe(true);
		expect(hasEnoughAcceptedReviewers(paper('accepted', 'pending'), 2)).toBe(false);
	});

	it('defaults to 3 reviewers', () => {
		expect(DEFAULT_MIN_ACCEPTED_REVIEWERS).toBe(3);
		expect(parseMinAcceptedReviewers(undefined)).toBe(3);
		expect(parseMinAcceptedReviewers('')).toBe(3);
	});

	it('accepts whole numbers from 1 to 3', () => {
		expect(parseMinAcceptedReviewers('1')).toBe(1);
		expect(parseMinAcceptedReviewers(' 2 ')).toBe(2);
		expect(parseMinAcceptedReviewers(3)).toBe(3);
	});

	it('falls back to the default for invalid values', () => {
		for (const value of ['0', '4', '-1', '1.5', 'two']) {
			expect(parseMinAcceptedReviewers(value)).toBe(3);
		}
	});
});
