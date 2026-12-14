import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	storedPaper: null as any,
	findOneAndUpdate: vi.fn(),
	hubFindOne: vi.fn(),
	hubFindByIdAndUpdate: vi.fn(),
	authorizeReviewerAssignment: vi.fn(),
	transitionPaperStatus: vi.fn(),
	minAccepted: 3
}));

function chain(value: unknown) {
	const query: any = { select: () => query, lean: () => query, exec: async () => value };
	return query;
}

vi.mock('$lib/db/mongooseConnection', () => ({ start_mongo: vi.fn(async () => undefined) }));
vi.mock('$lib/db/models/User', () => ({ default: {} }));
vi.mock('$lib/db/models/Hub', () => ({
	default: {
		findOne: (...args: unknown[]) => chain(mocks.hubFindOne(...args)),
		findByIdAndUpdate: (...args: unknown[]) => {
			mocks.hubFindByIdAndUpdate(...args);
			return { exec: async () => ({}) };
		}
	}
}));
vi.mock('$lib/db/models/Paper', () => ({
	default: {
		findOne: () => chain(mocks.storedPaper),
		findOneAndUpdate: (...args: unknown[]) => {
			mocks.findOneAndUpdate(...args);
			return chain(mocks.storedPaper ? { ...mocks.storedPaper } : null);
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

import { DELETE, POST, PUT } from './+server';

const AUTHOR = { id: 'author-1' };

function storedPaper(...responseStatuses: string[]) {
	return {
		id: 'paper-1',
		_id: 'paper-1',
		status: 'reviewer assignment',
		hubId: null,
		peer_review: { responses: responseStatuses.map((status) => ({ status })) }
	};
}

/** What the negotiation page sends: the whole paper, edited fields included. */
function pageBody(overrides: Record<string, unknown> = {}) {
	return {
		id: 'paper-1',
		mainAuthor: { id: 'attacker' },
		correspondingAuthor: 'attacker',
		coAuthors: [{ id: 'attacker' }],
		authors: [{ id: 'attacker' }],
		submittedBy: 'attacker',
		title: 'Rewritten title',
		abstract: 'Rewritten abstract',
		keywords: ['x'],
		pdfUrl: '/evil.pdf',
		status: 'reviewer assignment',
		price: 120,
		paperPictures: ['img-1'],
		hubId: null,
		// The client copy must never be stored or counted: it claims three acceptances.
		peer_review: {
			responses: [{ status: 'accepted' }, { status: 'accepted' }, { status: 'accepted' }]
		},
		...overrides
	};
}

function request(method: string, body: unknown) {
	return new Request('http://localhost', { method, body: JSON.stringify(body) });
}

function post(body: unknown, user: unknown = AUTHOR, slug = 'paper-1') {
	return POST({ request: request('POST', body), locals: { user }, params: { slug } } as any);
}

function lastSet() {
	return mocks.findOneAndUpdate.mock.calls.at(-1)?.[1]?.$set ?? {};
}

beforeEach(() => {
	vi.clearAllMocks();
	mocks.minAccepted = 3;
	mocks.storedPaper = storedPaper('accepted', 'pending');
	mocks.authorizeReviewerAssignment.mockResolvedValue({ allowed: true, roleKeys: ['Author'] });
	mocks.transitionPaperStatus.mockResolvedValue({ id: 'paper-1', status: 'in review' });
	mocks.hubFindOne.mockReturnValue({ _id: 'hub-1' });
});

describe('POST — only the fields of the negotiation page are written', () => {
	it('ignores authorship, title, abstract, keywords, pdf and peer_review from the client', async () => {
		const response = await post(pageBody());

		expect(response.status).toBe(201);
		const set = lastSet();
		expect(Object.keys(set).sort()).toEqual(
			['hubId', 'isLinkedToHub', 'paperPictures', 'price', 'updatedAt'].sort()
		);
		expect(set).toMatchObject({ price: 120, paperPictures: ['img-1'], hubId: null });
	});

	it('updates the paper of the URL and rejects a different id in the body', async () => {
		const response = await post(pageBody({ id: 'other-paper' }));

		expect(response.status).toBe(400);
		expect(mocks.findOneAndUpdate).not.toHaveBeenCalled();
	});

	it('rejects an invalid price', async () => {
		expect((await post(pageBody({ price: -1 }))).status).toBe(400);
		expect((await post(pageBody({ price: 'abc' }))).status).toBe(400);
	});

	it('requires a signed-in user who can manage the reviewers', async () => {
		expect((await post(pageBody(), null)).status).toBe(401);

		mocks.authorizeReviewerAssignment.mockResolvedValue({ allowed: false, reason: 'x' });
		expect((await post(pageBody(), { id: 'stranger' })).status).toBe(403);
		expect(mocks.findOneAndUpdate).not.toHaveBeenCalled();
	});

	it('returns 404 for an unknown paper', async () => {
		mocks.storedPaper = null;
		expect((await post(pageBody())).status).toBe(404);
	});

	it('links an open Hub and refuses one that does not accept submissions', async () => {
		const linked = await post(pageBody({ hubId: { id: 'hub-1' }, isLinkedToHub: true }));
		expect(linked.status).toBe(201);
		expect(lastSet()).toMatchObject({ hubId: 'hub-1', isLinkedToHub: true });
		expect(mocks.hubFindByIdAndUpdate).toHaveBeenCalled();

		mocks.hubFindOne.mockReturnValue(null);
		const refused = await post(pageBody({ hubId: 'closed-hub', isLinkedToHub: true }));
		expect(refused.status).toBe(400);
	});
});

describe('POST — Submit to Review', () => {
	it('refuses while fewer reviewers than the minimum accepted (stored state, not the request)', async () => {
		const response = await post(pageBody({ status: 'in review' }));

		expect(response.status).toBe(409);
		expect(await response.json()).toMatchObject({
			code: 'not_enough_reviewers',
			acceptedReviewers: 1,
			minAcceptedReviewers: 3
		});
		expect(mocks.findOneAndUpdate).not.toHaveBeenCalled();
		expect(mocks.transitionPaperStatus).not.toHaveBeenCalled();
	});

	it('sends to review once the configured minimum accepted', async () => {
		mocks.minAccepted = 1;

		const response = await post(pageBody({ status: 'in review' }));

		expect(response.status).toBe(201);
		expect(mocks.transitionPaperStatus).toHaveBeenCalledWith(
			expect.objectContaining({
				action: 'paper.sendToReview',
				expectedStatus: 'reviewer assignment'
			})
		);
	});

	it('still saves drafts without the minimum', async () => {
		const response = await post(pageBody());

		expect(response.status).toBe(201);
		expect(mocks.transitionPaperStatus).not.toHaveBeenCalled();
	});

	it('refuses other status changes', async () => {
		expect((await post(pageBody({ status: 'published' }))).status).toBe(400);
	});
});

describe('PUT / DELETE — cover images', () => {
	function put(body: unknown, user: unknown = AUTHOR) {
		return PUT({
			request: request('PUT', body),
			locals: { user },
			params: { slug: 'paper-1' }
		} as any);
	}
	function del(body: unknown, user: unknown = AUTHOR) {
		return DELETE({
			request: request('DELETE', body),
			locals: { user },
			params: { slug: 'paper-1' }
		} as any);
	}

	it('require a signed-in user', async () => {
		expect((await put({ paperPictures: ['img-1'] }, null)).status).toBe(401);
		expect((await del({ imageId: 'img-1' }, null)).status).toBe(401);
		expect(mocks.findOneAndUpdate).not.toHaveBeenCalled();
	});

	it('require permission to manage the paper', async () => {
		mocks.authorizeReviewerAssignment.mockResolvedValue({ allowed: false, reason: 'x' });

		expect((await put({ paperPictures: ['img-1'] }, { id: 'stranger' })).status).toBe(403);
		expect((await del({ imageId: 'img-1' }, { id: 'stranger' })).status).toBe(403);
		expect(mocks.findOneAndUpdate).not.toHaveBeenCalled();
	});

	it('return 404 for an unknown paper', async () => {
		mocks.storedPaper = null;

		expect((await put({ paperPictures: [] })).status).toBe(404);
		expect((await del({ imageId: 'img-1' })).status).toBe(404);
	});

	it('update the images for an allowed user', async () => {
		expect((await put({ paperPictures: ['img-2'] })).status).toBe(200);
		expect(mocks.findOneAndUpdate.mock.calls[0][1]).toEqual({
			$set: { paperPictures: ['img-2'] }
		});

		expect((await del({ imageId: 'img-2' })).status).toBe(200);
		expect(mocks.findOneAndUpdate.mock.calls[1][1]).toEqual({ $pull: { paperPictures: 'img-2' } });
	});

	it('DELETE requires an imageId', async () => {
		expect((await del({})).status).toBe(400);
	});
});
