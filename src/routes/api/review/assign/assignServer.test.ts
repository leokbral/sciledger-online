import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	paperFindOne: vi.fn(),
	userFindOne: vi.fn(),
	hasReviewerCapability: vi.fn(),
	savePending: vi.fn(),
	findActive: vi.fn()
}));

vi.mock('$lib/db/mongooseConnection', () => ({ start_mongo: vi.fn(async () => undefined) }));
vi.mock('$lib/db/models/Paper', () => ({ default: { findOne: mocks.paperFindOne } }));
vi.mock('$lib/db/models/User', () => ({ default: { findOne: mocks.userFindOne } }));
vi.mock('$lib/db/models/PaperReviewInvitation', () => ({
	default: vi.fn(function (this: Record<string, unknown>, doc: Record<string, unknown>) {
		Object.assign(this, doc);
	})
}));
vi.mock('$lib/server/authorization/authorizationService', () => ({
	authorizeReviewerAssignment: vi.fn(async () => ({ allowed: true, roleKeys: ['Author'] }))
}));
vi.mock('$lib/server/authorization/reviewerCapability', () => ({
	hasReviewerCapability: mocks.hasReviewerCapability
}));
vi.mock('$lib/server/payments/paperPaymentService', () => ({
	getReviewerInvitationPaymentGate: vi.fn(async () => ({ allowed: true }))
}));
vi.mock('$lib/server/reviewInvitationLifecycle', () => ({
	emitPaperReviewInvitationEvent: vi.fn(async () => undefined)
}));
vi.mock('$lib/server/reviewInvitations', () => ({
	buildDuplicateInvitationDetails: vi.fn(),
	findActiveReviewInvitation: mocks.findActive,
	getIdAliases: (value: { id: string }) => [value.id],
	getNewReviewInvitationExpiresAt: () => new Date(),
	savePendingReviewInvitationOrFindExisting: mocks.savePending,
	selectInvitationRole: () => 'author'
}));

function request(reviewerIds: string[]) {
	return {
		request: new Request('http://localhost/api/review/assign', {
			method: 'POST',
			body: JSON.stringify({ paperId: 'paper-1', reviewerIds })
		}),
		locals: { user: { id: 'author-1' } }
	} as any;
}

beforeEach(() => {
	vi.clearAllMocks();
	mocks.paperFindOne.mockResolvedValue({
		id: 'paper-1',
		mainAuthor: 'author-1',
		peer_review: { reviewType: 'selected' },
		save: vi.fn(async () => undefined)
	});
	mocks.userFindOne.mockResolvedValue({ id: 'user-2', _id: 'user-2' });
	mocks.findActive.mockResolvedValue(null);
	mocks.savePending.mockImplementation(async (invitation: unknown) => ({
		created: true,
		invitation
	}));
});

describe('POST /api/review/assign', () => {
	it('refuses to invite a user without the reviewer capability', async () => {
		mocks.hasReviewerCapability.mockResolvedValue(false);
		const { POST } = await import('./+server');

		const response = await POST(request(['user-2']));
		const body = await response.json();

		expect(response.status).toBe(403);
		expect(body.error).toBe('User does not have the reviewer role.');
		expect(mocks.savePending).not.toHaveBeenCalled();
	});

	it('invites a user with the reviewer capability', async () => {
		mocks.hasReviewerCapability.mockResolvedValue(true);
		const { POST } = await import('./+server');

		const response = await POST(request(['user-2']));
		const body = await response.json();

		expect(response.status).toBe(200);
		expect(body.invitations).toBe(1);
		expect(mocks.savePending).toHaveBeenCalledTimes(1);
	});
});
