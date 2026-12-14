import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	queueFindOne: vi.fn(),
	can: vi.fn(),
	isSuperAdmin: vi.fn(),
	resolveEffectiveHubRoles: vi.fn(),
	getEffectiveHubMemberForUser: vi.fn()
}));

vi.mock('$lib/db/models/ReviewQueue', () => ({
	default: { findOne: (...args: unknown[]) => ({ lean: async () => mocks.queueFindOne(...args) }) }
}));
vi.mock('$lib/server/authorization/authorizationService', () => ({ can: mocks.can }));
vi.mock('$lib/server/authorization/superAdmin', () => ({ isSuperAdmin: mocks.isSuperAdmin }));
vi.mock('$lib/server/authorization/effectiveHubRoles', () => ({
	resolveEffectiveHubRoles: mocks.resolveEffectiveHubRoles,
	getEffectiveHubMemberForUser: mocks.getEffectiveHubMemberForUser
}));

import { canViewPaper } from './paperAccess';

function paper(overrides: Record<string, unknown> = {}) {
	return {
		id: 'paper-1',
		status: 'in review',
		hubId: null,
		mainAuthor: 'author-1',
		correspondingAuthor: { id: 'corresponding-1' },
		submittedBy: 'submitter-1',
		coAuthors: [{ _id: 'coauthor-1' }],
		peer_review: {
			responses: [
				{ reviewerId: 'reviewer-accepted', status: 'accepted' },
				{ reviewerId: 'reviewer-done', status: 'completed' },
				{ reviewerId: 'reviewer-invited', status: 'pending' },
				{ reviewerId: 'reviewer-declined', status: 'declined' }
			]
		},
		...overrides
	};
}

const user = (id: string) => ({ id });

beforeEach(() => {
	vi.clearAllMocks();
	mocks.queueFindOne.mockResolvedValue(null);
	mocks.can.mockResolvedValue(false);
	mocks.isSuperAdmin.mockResolvedValue(false);
	mocks.resolveEffectiveHubRoles.mockResolvedValue({});
	mocks.getEffectiveHubMemberForUser.mockReturnValue(null);
});

describe('canViewPaper', () => {
	it('lets anyone see a published paper, signed in or not', async () => {
		expect(await canViewPaper(null, paper({ status: 'published' }))).toEqual({
			allowed: true,
			reason: 'published'
		});
	});

	it('requires a signed-in user for unpublished papers', async () => {
		expect(await canViewPaper(null, paper())).toEqual({
			allowed: false,
			reason: 'not_signed_in'
		});
	});

	it.each(['author-1', 'corresponding-1', 'submitter-1', 'coauthor-1'])(
		'lets the author %s see it',
		async (id) => {
			expect(await canViewPaper(user(id), paper())).toMatchObject({
				allowed: true,
				reason: 'author'
			});
		}
	);

	it('lets reviewers who accepted or completed see it', async () => {
		expect((await canViewPaper(user('reviewer-accepted'), paper())).reason).toBe('reviewer');
		expect((await canViewPaper(user('reviewer-done'), paper())).reason).toBe('reviewer');
	});

	it('does not let invited or declined reviewers see it', async () => {
		expect((await canViewPaper(user('reviewer-invited'), paper())).allowed).toBe(false);
		expect((await canViewPaper(user('reviewer-declined'), paper())).allowed).toBe(false);
	});

	it('lets a reviewer who accepted through the review queue see it', async () => {
		mocks.queueFindOne.mockResolvedValue({ status: 'accepted' });

		expect(await canViewPaper(user('queue-reviewer'), paper())).toMatchObject({
			allowed: true,
			reason: 'reviewer'
		});
		expect(mocks.queueFindOne).toHaveBeenCalledWith({
			paperId: { $in: ['paper-1'] },
			reviewer: { $in: ['queue-reviewer'] },
			status: 'accepted'
		});
	});

	it.each([
		['owner', { primaryRoleKey: 'HubOwner' }],
		['editor', { primaryRoleKey: 'HubEditor', canAssignReviewers: true }],
		['reviewer', { primaryRoleKey: 'HubReviewer', canReview: true }]
	])("lets the Hub's %s see the Hub's paper", async (_role, member) => {
		mocks.getEffectiveHubMemberForUser.mockReturnValue(member);

		expect(await canViewPaper(user('hub-person'), paper({ hubId: 'hub-1' }))).toMatchObject({
			allowed: true,
			reason: 'hub_member'
		});
		expect(mocks.resolveEffectiveHubRoles).toHaveBeenCalledWith('hub-1');
	});

	it('does not let a plain Hub member see it', async () => {
		mocks.getEffectiveHubMemberForUser.mockReturnValue({ primaryRoleKey: 'HubMember' });

		expect((await canViewPaper(user('member'), paper({ hubId: 'hub-1' }))).allowed).toBe(false);
	});

	it('does not look up Hub roles for standalone papers', async () => {
		await canViewPaper(user('stranger'), paper());

		expect(mocks.resolveEffectiveHubRoles).not.toHaveBeenCalled();
	});

	it('lets platform admins and the super admin see it', async () => {
		mocks.can.mockResolvedValue(true);
		expect((await canViewPaper(user('admin'), paper())).reason).toBe('platform_admin');

		mocks.can.mockResolvedValue(false);
		mocks.isSuperAdmin.mockResolvedValue(true);
		expect((await canViewPaper(user('super'), paper())).reason).toBe('platform_admin');
	});

	it('refuses anyone else', async () => {
		expect(await canViewPaper(user('stranger'), paper())).toEqual({
			allowed: false,
			reason: 'no_access'
		});
	});
});
