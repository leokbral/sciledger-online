import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	distinct: vi.fn(),
	find: vi.fn(),
	hasReviewerCapability: vi.fn()
}));

vi.mock('$lib/db/mongooseConnection', () => ({ start_mongo: vi.fn(async () => undefined) }));
vi.mock('$lib/db/models/UserRoleAssignment', () => ({ default: { distinct: mocks.distinct } }));
vi.mock('$lib/db/models/User', () => ({ default: { find: mocks.find } }));
vi.mock('$lib/server/authorization/reviewerCapability', () => ({
	hasReviewerCapability: mocks.hasReviewerCapability
}));

const paper = {
	id: 'paper-1',
	mainAuthor: 'author-1',
	coAuthors: ['coauthor-1'],
	submittedBy: 'author-1'
};

function user(id: string, firstName: string) {
	return { id, _id: id, firstName, lastName: 'Test', username: `@${firstName.toLowerCase()}` };
}

beforeEach(() => {
	vi.clearAllMocks();
	mocks.distinct.mockResolvedValue([
		'reviewer-b',
		'reviewer-a',
		'author-1',
		'coauthor-1',
		'member-1'
	]);
	mocks.find.mockReturnValue({
		lean: async () => [
			user('reviewer-b', 'Bruno'),
			user('author-1', 'Ana'),
			user('coauthor-1', 'Caio'),
			user('member-1', 'Mara'),
			user('reviewer-a', 'Alice')
		]
	});
	mocks.hasReviewerCapability.mockImplementation(async (u: { id: string }) =>
		['reviewer-a', 'reviewer-b', 'author-1', 'coauthor-1'].includes(u.id)
	);
});

describe('loadReviewerCandidatesForPaper', () => {
	it('lists reviewers without a conflict of interest, sorted by name', async () => {
		const { loadReviewerCandidatesForPaper } = await import('./reviewerCandidates');

		const candidates = await loadReviewerCandidatesForPaper(paper);

		expect(candidates.map((c: { id: string }) => c.id)).toEqual(['reviewer-a', 'reviewer-b']);
	});

	it('loads only public profile fields', async () => {
		const { PUBLIC_USER_FIELDS } = await import('$lib/server/users/userProjection');
		const { loadReviewerCandidatesForPaper } = await import('./reviewerCandidates');

		await loadReviewerCandidatesForPaper(paper);

		expect(mocks.find.mock.calls[0][1]).toBe(PUBLIC_USER_FIELDS);
	});

	it('returns an empty list when nobody has a role', async () => {
		mocks.distinct.mockResolvedValue([]);
		const { loadReviewerCandidatesForPaper } = await import('./reviewerCandidates');

		expect(await loadReviewerCandidatesForPaper(paper)).toEqual([]);
		expect(mocks.find).not.toHaveBeenCalled();
	});
});
