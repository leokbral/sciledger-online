import { describe, expect, it } from 'vitest';
import { summarizeReviewerActivity, type ReviewerResponseTiming } from './reviewStats';

const paper = (...responses: ReviewerResponseTiming[]) => ({ peer_review: { responses } });

const completed = (overrides: ReviewerResponseTiming = {}): ReviewerResponseTiming => ({
	reviewerId: 'u1',
	status: 'completed',
	responseDate: '2026-01-01T00:00:00Z',
	completedAt: '2026-01-03T00:00:00Z',
	...overrides
});

describe('summarizeReviewerActivity', () => {
	it('reports nothing reviewed when there is nothing to measure', () => {
		const empty = { totalReviewed: 0, averageReviewDays: null };
		expect(summarizeReviewerActivity([], ['u1'])).toEqual(empty);
		expect(summarizeReviewerActivity(undefined, ['u1'])).toEqual(empty);
		expect(summarizeReviewerActivity([{}, { peer_review: null }], ['u1'])).toEqual(empty);
	});

	describe('total articles reviewed', () => {
		it('counts each paper with a completed review by this reviewer', () => {
			expect(
				summarizeReviewerActivity([paper(completed()), paper(completed())], ['u1']).totalReviewed
			).toBe(2);
		});

		it('counts a paper once even with several completed responses (for example two rounds)', () => {
			expect(
				summarizeReviewerActivity([paper(completed(), completed())], ['u1']).totalReviewed
			).toBe(1);
		});

		it('ignores reviews that are not completed and other reviewers', () => {
			const papers = [
				paper({ reviewerId: 'u1', status: 'accepted' }),
				paper({ reviewerId: 'u1', status: 'pending' }),
				paper({ reviewerId: 'u1', status: 'declined' }),
				paper(completed({ reviewerId: 'other' }))
			];
			expect(summarizeReviewerActivity(papers, ['u1']).totalReviewed).toBe(0);
		});

		it('counts a completed review even when its dates are missing', () => {
			const activity = summarizeReviewerActivity(
				[paper(completed({ responseDate: undefined, completedAt: undefined }))],
				['u1']
			);
			expect(activity).toEqual({ totalReviewed: 1, averageReviewDays: null });
		});
	});

	describe('average review time', () => {
		it('averages acceptance-to-completion time in days', () => {
			const papers = [
				paper(completed()),
				paper(
					completed({
						responseDate: '2026-02-01T00:00:00Z',
						completedAt: '2026-02-05T00:00:00Z'
					})
				)
			];
			expect(summarizeReviewerActivity(papers, ['u1']).averageReviewDays).toBe(3);
		});

		it('only counts the given reviewer, matching any of their id aliases', () => {
			const papers = [
				paper(
					completed({ reviewerId: 'other', completedAt: '2026-01-11T00:00:00Z' }),
					completed({ reviewerId: 'legacy-id', completedAt: '2026-01-02T12:00:00Z' })
				)
			];
			expect(summarizeReviewerActivity(papers, ['u1', 'legacy-id'])).toEqual({
				totalReviewed: 1,
				averageReviewDays: 1.5
			});
		});

		it('skips invalid dates and end dates before the start', () => {
			const papers = [
				paper(
					completed({ responseDate: 'not a date' }),
					completed({ responseDate: '2026-01-05', completedAt: '2026-01-01' })
				)
			];
			expect(summarizeReviewerActivity(papers, ['u1'])).toEqual({
				totalReviewed: 1,
				averageReviewDays: null
			});
		});
	});
});
