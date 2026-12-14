import ReviewQueue from '$lib/db/models/ReviewQueue';
import { can } from '$lib/server/authorization/authorizationService';
import {
	getEffectiveHubMemberForUser,
	resolveEffectiveHubRoles
} from '$lib/server/authorization/effectiveHubRoles';
import { getUserIdAliases, normalizeEntityId } from '$lib/server/authorization/roleResolver';
import { isSuperAdmin } from '$lib/server/authorization/superAdmin';

/**
 * Who can see a paper (and so its PDF). Follows the rule the review pages
 * already apply:
 * - published papers: anyone, signed in or not;
 * - otherwise a signed-in user who is an author, an accepted reviewer, the
 *   owner, an editor or a reviewer of the paper's Hub, or a platform admin.
 */
export type PaperViewReason =
	| 'published'
	| 'author'
	| 'reviewer'
	| 'hub_member'
	| 'platform_admin'
	| 'not_signed_in'
	| 'no_access';

export type PaperViewAccess = { allowed: boolean; reason: PaperViewReason };

/** Fields of a paper the rule reads; load them when fetching the paper. */
export const PAPER_ACCESS_FIELDS = {
	id: 1,
	_id: 1,
	status: 1,
	hubId: 1,
	mainAuthor: 1,
	correspondingAuthor: 1,
	submittedBy: 1,
	coAuthors: 1,
	authors: 1,
	'peer_review.responses': 1
} as const;

function includesAlias(value: unknown, aliases: string[]) {
	const id = normalizeEntityId(value);
	return !!id && aliases.includes(id);
}

export function isPaperAuthor(paper: any, aliases: string[]) {
	return [
		paper?.mainAuthor,
		paper?.correspondingAuthor,
		paper?.submittedBy,
		...(Array.isArray(paper?.coAuthors) ? paper.coAuthors : []),
		...(Array.isArray(paper?.authors) ? paper.authors : [])
	].some((candidate) => includesAlias(candidate, aliases));
}

export function isAcceptedReviewer(paper: any, aliases: string[]) {
	return (paper?.peer_review?.responses ?? []).some(
		(response: any) =>
			(response?.status === 'accepted' || response?.status === 'completed') &&
			includesAlias(response?.reviewerId, aliases)
	);
}

async function hasAcceptedViaQueue(paper: any, aliases: string[]) {
	const paperIds = [paper?.id, paper?._id].filter(Boolean).map(String);
	if (paperIds.length === 0) return false;
	const accepted = await ReviewQueue.findOne({
		paperId: { $in: paperIds },
		reviewer: { $in: aliases },
		status: 'accepted'
	}).lean();
	return !!accepted;
}

async function isHubOwnerEditorOrReviewer(paper: any, user: any) {
	if (!normalizeEntityId(paper?.hubId)) return false;
	const hubRoles = await resolveEffectiveHubRoles(paper.hubId);
	const member: any = getEffectiveHubMemberForUser(hubRoles, user);
	return (
		member?.primaryRoleKey === 'HubOwner' ||
		member?.canAssignReviewers === true ||
		member?.canReview === true
	);
}

async function isPlatformAdmin(user: any) {
	return (await isSuperAdmin(user)) || (await can(user, 'rbac.manage'));
}

export async function canViewPaper(user: any, paper: any): Promise<PaperViewAccess> {
	if (paper?.status === 'published') return { allowed: true, reason: 'published' };
	if (!user) return { allowed: false, reason: 'not_signed_in' };

	const aliases = getUserIdAliases(user);
	if (isPaperAuthor(paper, aliases)) return { allowed: true, reason: 'author' };
	if (isAcceptedReviewer(paper, aliases)) return { allowed: true, reason: 'reviewer' };
	if (await isHubOwnerEditorOrReviewer(paper, user)) {
		return { allowed: true, reason: 'hub_member' };
	}
	if (await hasAcceptedViaQueue(paper, aliases)) return { allowed: true, reason: 'reviewer' };
	if (await isPlatformAdmin(user)) return { allowed: true, reason: 'platform_admin' };

	return { allowed: false, reason: 'no_access' };
}

/** Whether the user is a platform admin, for files that belong to no paper. */
export { isPlatformAdmin };
