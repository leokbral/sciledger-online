import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	resolveRoleAssignments: vi.fn(),
	roleFind: vi.fn()
}));

vi.mock('$lib/db/mongooseConnection', () => ({ start_mongo: vi.fn(async () => undefined) }));
vi.mock('$lib/db/models/Role', () => ({ default: { find: mocks.roleFind } }));
vi.mock('./roleResolver', async (importOriginal) => {
	const actual = await importOriginal<typeof import('./roleResolver')>();
	return {
		...actual,
		resolveResourceContext: vi.fn(async (resource: any) => ({
			paper: resource?.paper,
			paperId: actual.normalizeEntityId(resource?.paper),
			hubId: actual.normalizeEntityId(resource?.paper?.hubId)
		})),
		resolveRoleAssignments: mocks.resolveRoleAssignments
	};
});

import { authorizePaperWorkflowAction, authorizeReviewerAssignment } from './authorizationService';

const author = { id: 'author-1' };
const coAuthor = { id: 'coauthor-1' };
const stranger = { id: 'stranger-1' };

const standalonePaper = {
	id: 'paper-1',
	mainAuthor: { id: 'author-1', firstName: 'Ana' },
	coAuthors: ['coauthor-1'],
	submittedBy: 'author-1'
};
const hubPaper = { ...standalonePaper, hubId: 'hub-1', isLinkedToHub: true };

beforeEach(() => {
	vi.clearAllMocks();
	// Nobody holds paper.assignReviewers: only the author rule can allow.
	mocks.resolveRoleAssignments.mockResolvedValue([]);
});

describe('authorizeReviewerAssignment', () => {
	it('lets the authors of a standalone paper choose its reviewers', async () => {
		expect((await authorizeReviewerAssignment(author, standalonePaper)).allowed).toBe(true);
		expect((await authorizeReviewerAssignment(coAuthor, standalonePaper)).allowed).toBe(true);
	});

	it('reports the Author role for authors', async () => {
		const result = await authorizeReviewerAssignment(author, standalonePaper);

		expect(result.roleKeys).toEqual(['Author']);
		expect(result.reason).toBeUndefined();
	});

	it('denies users who are not authors of the standalone paper', async () => {
		const result = await authorizeReviewerAssignment(stranger, standalonePaper);

		expect(result.allowed).toBe(false);
	});

	it('does not let authors choose reviewers for a Hub paper', async () => {
		const result = await authorizeReviewerAssignment(author, hubPaper);

		expect(result.allowed).toBe(false);
	});
});

describe('authorizePaperWorkflowAction', () => {
	it('lets the authors of a standalone paper send it to review', async () => {
		const result = await authorizePaperWorkflowAction(
			author,
			'paper.sendToReview',
			standalonePaper
		);

		expect(result.allowed).toBe(true);
	});

	it('does not let authors send a Hub paper to review', async () => {
		const result = await authorizePaperWorkflowAction(author, 'paper.sendToReview', hubPaper);

		expect(result.allowed).toBe(false);
	});

	it('does not extend other editorial permissions to authors', async () => {
		for (const permission of ['paper.publish', 'paper.accept', 'paper.reject'] as const) {
			const result = await authorizePaperWorkflowAction(author, permission, standalonePaper);
			expect(result.allowed).toBe(false);
		}
	});
});
