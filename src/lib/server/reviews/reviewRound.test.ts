import { describe, expect, it } from 'vitest';
import { currentReviewRound, resolveSubmissionReviewRound } from './reviewRound';

describe('currentReviewRound', () => {
	it('reads the stored round and defaults to 1', () => {
		expect(currentReviewRound({ reviewRound: 2 })).toBe(2);
		expect(currentReviewRound({})).toBe(1);
		expect(currentReviewRound({ reviewRound: 'x' })).toBe(1);
		expect(currentReviewRound(null)).toBe(1);
	});
});

describe('resolveSubmissionReviewRound', () => {
	it('uses the round stored on the paper', () => {
		expect(resolveSubmissionReviewRound({ status: 'in review', reviewRound: 2 })).toEqual({
			ok: true,
			round: 2
		});
		expect(resolveSubmissionReviewRound({ status: 'in review' }, '1')).toEqual({
			ok: true,
			round: 1
		});
	});

	it('refuses a client round that differs from the paper (no early final review)', () => {
		const result = resolveSubmissionReviewRound({ status: 'in review', reviewRound: 1 }, 2);

		expect(result).toMatchObject({ ok: false, status: 409, code: 'review_round_mismatch' });
		expect(result).toMatchObject({ currentRound: 1 });
	});

	it('refuses reviews while the paper is not in a review phase', () => {
		for (const status of ['reviewer assignment', 'needing corrections', 'published', '']) {
			expect(resolveSubmissionReviewRound({ status, reviewRound: 1 })).toMatchObject({
				ok: false,
				code: 'review_not_open'
			});
		}
	});

	it('accepts reviews in the final review phase', () => {
		expect(
			resolveSubmissionReviewRound({ status: 'under final review', reviewRound: 3 }, 3)
		).toEqual({ ok: true, round: 3 });
	});
});
