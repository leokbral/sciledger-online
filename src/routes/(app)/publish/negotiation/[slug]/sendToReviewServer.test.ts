import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	storedPaper: null as any,
	findByIdAndUpdate: vi.fn(),
	authorizeReviewerAssignment: vi.fn(),
	transitionPaperStatus: vi.fn(),
	minAccepted: 3
}));

vi.mock('$lib/db/mongooseConnection', () => ({ start_mongo: vi.fn(async () => undefined) }));
vi.mock('$lib/db/models/User', () => ({ default: {} }));
vi.mock('$lib/db/models/Hub', () => ({ default: { findByIdAndUpdate: vi.fn() } }));
vi.mock('$lib/db/models/Paper', () => ({
	default: {
		findById: () => ({ lean: () => ({ exec: async () => mocks.storedPaper }) }),
		findByIdAndUpdate: (...args: unknown[]) => {
			mocks.findByIdAndUpdate(...args);
			return { lean: () => ({ exec: async () => ({ ...mocks.storedPaper }) }) };
		}
	}
}));
vi.mock('$lib/server/authorization/authorizationService', () => ({
	authorizeReviewerAssignment: mocks.authorizeReviewerAssignment
}));
vi.mock('$lib/server/authorization/editorialTransitionService', () => ({
	EditorialTransitionError: class extends Error {},
	transitionPaperStatus: mocks.transitionPaperStatus
}));
vi.mock('$lib/server/reviewers/reviewerRequirementsConfig', () => ({
	getMinAcceptedReviewers: () => mocks.minAccepted
}));

import { POST } from './+server';

function storedPaper(...responseStatuses: string[]) {
	return {
		id: 'paper-1',
		_id: 'paper-1',
		status: 'reviewer assignment',
		peer_review: { responses: responseStatuses.map((status) => ({ status })) }
	};
}

function body(overrides: Record<string, unknown> = {}) {
	return {
		id: 'paper-1',
		mainAuthor: { id: 'author-1' },
		correspondingAuthor: 'author-1',
		title: 'A paper',
		abstract: 'Abstract',
		keywords: ['k'],
		pdfUrl: '/pdf',
		submittedBy: 'author-1',
		coAuthors: [],
		authors: [],
		status: 'in review',
		// The client copy must never count: it claims three acceptances.
		peer_review: {
			responses: [{ status: 'accepted' }, { status: 'accepted' }, { status: 'accepted' }]
		},
		...overrides
	};
}

function call(payload: unknown, user: unknown = { id: 'author-1' }) {
	return POST({
		request: new Request('http://localhost', { method: 'POST', body: JSON.stringify(payload) }),
		locals: { user }
	} as any);
}

beforeEach(() => {
	vi.clearAllMocks();
	mocks.minAccepted = 3;
	mocks.storedPaper = storedPaper('accepted', 'pending');
	mocks.authorizeReviewerAssignment.mockResolvedValue({ allowed: true, roleKeys: ['Author'] });
	mocks.transitionPaperStatus.mockResolvedValue({ id: 'paper-1', status: 'in review' });
});

describe('POST /publish/negotiation/[slug] — Submit to Review', () => {
	it('refuses while fewer reviewers than the minimum accepted (stored state, not the request)', async () => {
		const response = await call(body());

		expect(response.status).toBe(409);
		expect(await response.json()).toMatchObject({
			code: 'not_enough_reviewers',
			acceptedReviewers: 1,
			minAcceptedReviewers: 3
		});
		expect(mocks.findByIdAndUpdate).not.toHaveBeenCalled();
		expect(mocks.transitionPaperStatus).not.toHaveBeenCalled();
	});

	it('sends to review once the configured minimum accepted', async () => {
		mocks.minAccepted = 1;

		const response = await call(body());

		expect(response.status).toBe(201);
		expect(mocks.transitionPaperStatus).toHaveBeenCalledWith(
			expect.objectContaining({
				action: 'paper.sendToReview',
				expectedStatus: 'reviewer assignment'
			})
		);
	});

	it('still saves drafts without the minimum', async () => {
		const response = await call(body({ status: 'reviewer assignment' }));

		expect(response.status).toBe(201);
		expect(mocks.transitionPaperStatus).not.toHaveBeenCalled();
	});

	it('rejects users who cannot manage the paper reviewers', async () => {
		mocks.authorizeReviewerAssignment.mockResolvedValue({
			allowed: false,
			reason: 'no_role_assignment'
		});

		const response = await call(body(), { id: 'stranger-1' });

		expect(response.status).toBe(403);
	});
});
