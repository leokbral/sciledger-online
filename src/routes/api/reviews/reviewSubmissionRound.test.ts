import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
	const Reviews: any = vi.fn(function (this: any, doc: Record<string, unknown>) {
		Object.assign(this, doc);
		this.save = vi.fn(async () => this);
	});
	Reviews.findOne = vi.fn();
	Reviews.find = vi.fn();
	return {
		Reviews,
		paper: null as any,
		authorize: vi.fn(),
		processReviewerPayout: vi.fn(),
		transitionPaperStatus: vi.fn(),
		emitReviewSubmittedEvent: vi.fn(),
		assignmentFind: vi.fn()
	};
});

vi.mock('$lib/db/mongooseConnection', () => ({ start_mongo: vi.fn(async () => undefined) }));
vi.mock('$lib/db/models/Review', () => ({ default: mocks.Reviews }));
vi.mock('$lib/db/models/Paper', () => ({
	default: { findOne: vi.fn(async () => mocks.paper) }
}));
vi.mock('$lib/db/models/ReviewAssignment', () => ({ default: { find: mocks.assignmentFind } }));
vi.mock('$lib/server/authorization/authorizationService', () => ({ authorize: mocks.authorize }));
vi.mock('$lib/server/payments/reviewerPayoutService', () => ({
	PAYABLE_REVIEW_ROUND: 2,
	processReviewerPayout: mocks.processReviewerPayout
}));
vi.mock('$lib/server/authorization/editorialTransitionService', () => ({
	EditorialTransitionError: class extends Error {},
	transitionPaperStatus: mocks.transitionPaperStatus
}));
vi.mock('$lib/server/paperLifecycleEvents', () => ({
	emitReviewSubmittedEvent: mocks.emitReviewSubmittedEvent
}));
vi.mock('$lib/server/reviewAttachment', () => ({
	isReviewAttachmentFile: () => false,
	saveReviewAttachmentFile: vi.fn(),
	validateReviewAttachmentFile: () => null
}));

import { POST } from './+server';

const reviewer = { id: 'reviewer-1' };

function paperInRound(reviewRound: number, status = 'in review') {
	return {
		id: 'paper-1',
		status,
		reviewRound,
		peer_review: {
			reviewType: 'selected',
			assignedReviewers: ['reviewer-1'],
			responses: [{ reviewerId: 'reviewer-1', status: 'accepted' }],
			reviews: []
		},
		save: vi.fn(async () => undefined)
	};
}

const validForm = {
	originality: 4,
	clarity: 4,
	literatureReview: 4,
	theoreticalFoundation: 4,
	methodology: 4,
	reproducibility: 4,
	results: 4,
	figures: 4,
	limitations: 4,
	language: 4,
	impact: 4,
	strengths: 'Good',
	weaknesses: 'Some',
	involvesHumanResearch: 'no',
	recommendation: 'accept_with_minor_revisions'
};

function submit(reviewRound?: number) {
	return POST({
		request: new Request('http://localhost/api/reviews', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({
				paperId: 'paper-1',
				reviewerId: 'reviewer-1',
				paperTitle: 'Paper',
				form: validForm,
				...(reviewRound === undefined ? {} : { reviewRound })
			})
		}),
		locals: { user: reviewer }
	} as any);
}

beforeEach(() => {
	vi.clearAllMocks();
	mocks.authorize.mockResolvedValue({ allowed: true });
	mocks.Reviews.findOne.mockResolvedValue(null);
	mocks.Reviews.find.mockResolvedValue([]);
	mocks.assignmentFind.mockResolvedValue([]);
	mocks.processReviewerPayout.mockResolvedValue({ status: 'paid' });
});

describe('POST /api/reviews — review round', () => {
	it('refuses a "round 2" review during round 1 and pays nothing', async () => {
		mocks.paper = paperInRound(1);

		const response = await submit(2);

		expect(response.status).toBe(409);
		expect(await response.json()).toMatchObject({
			code: 'review_round_mismatch',
			currentRound: 1
		});
		expect(mocks.Reviews).not.toHaveBeenCalled();
		expect(mocks.processReviewerPayout).not.toHaveBeenCalled();
	});

	it('files a round 1 review under round 1 without paying', async () => {
		mocks.paper = paperInRound(1);

		const response = await submit(1);

		expect(response.status).toBe(201);
		expect(mocks.Reviews.mock.calls[0][0].reviewRound).toBe(1);
		expect(mocks.processReviewerPayout).not.toHaveBeenCalled();
	});

	it('uses the stored round when the client sends none, and pays the final review', async () => {
		mocks.paper = paperInRound(2);

		const response = await submit();

		expect(response.status).toBe(201);
		expect(mocks.Reviews.mock.calls[0][0].reviewRound).toBe(2);
		expect(mocks.processReviewerPayout).toHaveBeenCalledWith(
			expect.objectContaining({ paperId: 'paper-1', reviewerId: 'reviewer-1' })
		);
	});

	it('refuses reviews when the paper is not in review', async () => {
		mocks.paper = paperInRound(1, 'needing corrections');

		const response = await submit(1);

		expect(response.status).toBe(409);
		expect(await response.json()).toMatchObject({ code: 'review_not_open' });
		expect(mocks.Reviews).not.toHaveBeenCalled();
	});
});
