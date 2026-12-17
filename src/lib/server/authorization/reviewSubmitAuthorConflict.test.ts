import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * An author never reviews their own paper. A Hub owner who is also an author of
 * a paper used to be offered the review form for it; the rule now refuses
 * `review.submit` to any author, whatever Hub role or review assignment they hold.
 */

const mocks = vi.hoisted(() => ({
	resolveRoleAssignments: vi.fn(),
	roleFind: vi.fn(),
	assignmentFindOne: vi.fn()
}));

vi.mock('$lib/db/mongooseConnection', () => ({ start_mongo: vi.fn(async () => undefined) }));
vi.mock('$lib/db/models/Role', () => ({ default: { find: mocks.roleFind } }));
vi.mock('$lib/db/models/ReviewAssignment', () => ({
	default: { findOne: mocks.assignmentFindOne }
}));
vi.mock('./roleResolver', async (importOriginal) => {
	const actual = await importOriginal<typeof import('./roleResolver')>();
	return {
		...actual,
		resolveResourceContext: vi.fn(async (resource: { paper?: { hubId?: unknown } }) => ({
			paper: resource?.paper,
			paperId: actual.normalizeEntityId(resource?.paper),
			hubId: actual.normalizeEntityId(resource?.paper?.hubId)
		})),
		resolveRoleAssignments: mocks.resolveRoleAssignments
	};
});

import { authorize } from './authorizationService';

const reviewerRole = {
	key: 'Reviewer',
	scopeType: 'global',
	scopeId: null,
	permissions: ['review.submit'],
	isActive: true
};

const paper = {
	id: 'paper-1',
	hubId: 'hub-1',
	mainAuthor: 'hub-owner-1',
	correspondingAuthor: 'corresponding-1',
	submittedBy: 'submitter-1',
	coAuthors: ['coauthor-1'],
	peer_review: { responses: [] }
};

const query = <T>(value: T) => ({
	session: () => ({ lean: async () => value })
});

beforeEach(() => {
	vi.clearAllMocks();
	mocks.resolveRoleAssignments.mockResolvedValue([
		{ roleKey: 'Reviewer', scopeType: 'global', scopeId: null }
	]);
	mocks.roleFind.mockImplementation(() => query([reviewerRole]));
	// Everybody here holds an accepted review assignment for the paper.
	mocks.assignmentFindOne.mockImplementation(() => query({ status: 'accepted' }));
});

describe('review.submit', () => {
	it.each([
		['main author', 'hub-owner-1'],
		['corresponding author', 'corresponding-1'],
		['submitter', 'submitter-1'],
		['co-author', 'coauthor-1']
	])('refuses the %s, even with a review assignment', async (_role, userId) => {
		const result = await authorize({ id: userId }, 'review.submit', { paper });

		expect(result.allowed).toBe(false);
		expect(result.reason).toBe('paper_author');
	});

	it('still lets an assigned reviewer who is not an author submit', async () => {
		const result = await authorize({ id: 'reviewer-1' }, 'review.submit', { paper });

		expect(result.allowed).toBe(true);
	});
});
