import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isHttpError, isRedirect } from '@sveltejs/kit';

/**
 * Authorship comes first. An author of a paper who also holds a role in its Hub
 * (owner, editor-in-chief, reviewer) used to be sent to the reviewer pages, where
 * the paper's own review form showed and the reviews did not. These tests run the
 * page loaders with the database mocked and check where each person ends up.
 */

const mocks = vi.hoisted(() => ({
	paper: null as Record<string, unknown> | null,
	hubMember: null as Record<string, unknown> | null,
	superAdmin: false
}));

const chain = (result: () => unknown) => {
	const query: Record<string, unknown> = {};
	query.populate = () => query;
	query.lean = () => query;
	query.exec = async () => result();
	query.then = (resolve: (value: unknown) => unknown) => Promise.resolve(result()).then(resolve);
	return query;
};

vi.mock('$lib/db/models/Paper', () => ({
	default: { findOne: () => chain(() => mocks.paper) }
}));
vi.mock('$lib/db/models/User', () => ({ default: { find: () => chain(() => []) } }));
vi.mock('$lib/db/models/Review', () => ({ default: {} }));
vi.mock('$lib/db/models/MessageFeed.js', () => ({
	default: { findOne: () => chain(() => null) }
}));
vi.mock('$lib/db/models/ReviewQueue', () => ({
	default: { findOne: () => chain(() => null) }
}));
vi.mock('$lib/db/mongooseConnection', () => ({ start_mongo: vi.fn(async () => undefined) }));
vi.mock('$lib/db/mongo', () => ({ start_mongo: vi.fn(async () => undefined) }));
vi.mock('$lib/server/authorization/effectiveHubRoles', () => ({
	resolveEffectiveHubRoles: vi.fn(async () => ({})),
	getEffectiveHubMemberForUser: vi.fn(() => mocks.hubMember)
}));
vi.mock('$lib/server/authorization/superAdmin', () => ({
	isSuperAdmin: vi.fn(async () => mocks.superAdmin)
}));
vi.mock('$lib/server/authorization/authorizationService', () => ({
	can: vi.fn(async () => false)
}));
vi.mock('$lib/server/authorization/adminAudit', () => ({ recordAdminAuditEvent: vi.fn() }));

import { load as viewLoad } from './view/[slug]/+page.server';
import { load as correctionsLoad } from './corrections/[slug]/+page.server';
import { load as inReviewLoad } from './inreview/[slug]/+page.server';
import { load as reviewerCorrectionLoad } from '../review/correction/[slug]/+page.server';

const PAPER_ID = 'paper-1';
const HUB = { id: 'hub-1', _id: 'hub-1', title: 'Fungal Insights' };

const HUB_OWNER = { primaryRoleKey: 'HubOwner', canAssignReviewers: true, canReview: true };
const HUB_REVIEWER = { primaryRoleKey: 'Reviewer', canAssignReviewers: false, canReview: true };

function paperWith(status: string) {
	return {
		id: PAPER_ID,
		_id: PAPER_ID,
		status,
		reviewRound: 1,
		hubId: HUB,
		isLinkedToHub: true,
		mainAuthor: { id: 'main-1', _id: 'main-1' },
		correspondingAuthor: 'corresponding-1',
		submittedBy: 'submitter-1',
		coAuthors: [{ id: 'coauthor-1', _id: 'coauthor-1' }],
		peer_review: {
			reviewType: 'selected',
			responses: [{ reviewerId: 'reviewer-1', status: 'completed' }],
			reviews: [{ id: 'review-1', status: 'submitted', reviewRound: 1 }]
		}
	};
}

type Outcome = { redirect?: string; status?: number; data?: Record<string, unknown> };

async function run(
	load: (event: never) => unknown,
	userId: string,
	hubMember: Record<string, unknown> | null = null
): Promise<Outcome> {
	mocks.hubMember = hubMember;
	const event = {
		locals: { user: { id: userId } },
		params: { slug: PAPER_ID },
		url: new URL('http://x')
	};
	try {
		return { data: (await load(event as never)) as Record<string, unknown> };
	} catch (thrown) {
		if (isRedirect(thrown)) return { redirect: thrown.location };
		if (isHttpError(thrown)) return { status: thrown.status };
		throw thrown;
	}
}

beforeEach(() => {
	mocks.paper = null;
	mocks.hubMember = null;
	mocks.superAdmin = false;
});

describe('needing corrections: an author who owns the Hub', () => {
	beforeEach(() => {
		mocks.paper = paperWith('needing corrections');
	});

	it('opening the paper link goes to the author corrections page', async () => {
		expect(await run(viewLoad, 'main-1', HUB_OWNER)).toEqual({
			redirect: `/publish/corrections/${PAPER_ID}`
		});
	});

	it('stays on the author corrections page, which carries the reviews', async () => {
		const outcome = await run(correctionsLoad, 'main-1', HUB_OWNER);

		expect(outcome.redirect).toBeUndefined();
		const paper = outcome.data?.paper as { peer_review: { reviews: unknown[] } };
		expect(paper.peer_review.reviews).toHaveLength(1);
	});

	it('is sent back from the reviewer corrections page to the author one', async () => {
		expect(await run(reviewerCorrectionLoad, 'main-1', HUB_OWNER)).toEqual({
			redirect: `/publish/corrections/${PAPER_ID}`
		});
	});
});

describe('needing corrections: every kind of author keeps the author view', () => {
	beforeEach(() => {
		mocks.paper = paperWith('needing corrections');
	});

	it.each([
		['main author', 'main-1'],
		['corresponding author', 'corresponding-1'],
		['submitter', 'submitter-1'],
		['co-author', 'coauthor-1']
	])('%s who reviews for the Hub', async (_role, userId) => {
		const outcome = await run(correctionsLoad, userId, HUB_REVIEWER);

		expect(outcome.redirect).toBeUndefined();
		expect(outcome.status).toBeUndefined();
	});

	it.each([
		['corresponding author', 'corresponding-1'],
		['submitter', 'submitter-1']
	])('%s without any Hub role (was refused before)', async (_role, userId) => {
		const outcome = await run(correctionsLoad, userId);

		expect(outcome.status).toBeUndefined();
		expect(outcome.data?.paper).toBeDefined();
	});
});

describe('needing corrections: people who are not authors', () => {
	beforeEach(() => {
		mocks.paper = paperWith('needing corrections');
	});

	it('the Hub owner goes to the reviewer corrections page and is let in', async () => {
		expect(await run(correctionsLoad, 'owner-1', HUB_OWNER)).toEqual({
			redirect: `/review/correction/${PAPER_ID}`
		});

		const outcome = await run(reviewerCorrectionLoad, 'owner-1', HUB_OWNER);
		expect(outcome.status).toBeUndefined();
		expect(outcome.data?.paper).toBeDefined();
	});

	it('the paper reviewer goes to the reviewer corrections page and may review', async () => {
		expect(await run(correctionsLoad, 'reviewer-1')).toEqual({
			redirect: `/review/correction/${PAPER_ID}`
		});

		const outcome = await run(reviewerCorrectionLoad, 'reviewer-1');
		expect(outcome.data?.canSubmitReview).toBe(true);
	});

	it('a stranger is refused everywhere', async () => {
		expect(await run(correctionsLoad, 'stranger-1')).toEqual({ status: 403 });
		expect(await run(reviewerCorrectionLoad, 'stranger-1')).toEqual({ status: 403 });
		expect(await run(viewLoad, 'stranger-1')).toEqual({ status: 403 });
	});
});

describe('in review', () => {
	beforeEach(() => {
		mocks.paper = paperWith('in review');
	});

	it('an author who owns the Hub stays on the author page with the reviews', async () => {
		expect(await run(viewLoad, 'coauthor-1', HUB_OWNER)).toEqual({
			redirect: `/publish/inreview/${PAPER_ID}`
		});

		const outcome = await run(inReviewLoad, 'coauthor-1', HUB_OWNER);
		expect(outcome.redirect).toBeUndefined();
		const paper = outcome.data?.paper as { peer_review: { reviews: unknown[] } };
		expect(paper.peer_review.reviews).toHaveLength(1);
	});

	it('the Hub owner who is not an author goes to the review page', async () => {
		expect(await run(inReviewLoad, 'owner-1', HUB_OWNER)).toEqual({
			redirect: `/review/inreview/${PAPER_ID}`
		});
	});

	it('the paper reviewer goes to the review page', async () => {
		expect(await run(inReviewLoad, 'reviewer-1')).toEqual({
			redirect: `/review/inreview/${PAPER_ID}`
		});
	});

	it('a stranger can no longer read the reviews on the author page', async () => {
		expect(await run(inReviewLoad, 'stranger-1')).toEqual({ status: 403 });
	});
});

describe('the read-only paper view recognises the Hub', () => {
	it('lets the Hub owner who is not an author read it, with the reviews', async () => {
		mocks.paper = paperWith('needing corrections');

		const outcome = await run(viewLoad, 'owner-1', HUB_OWNER);

		expect(outcome.status).toBeUndefined();
		expect(outcome.data?.canViewCorrections).toBe(true);
	});
});
