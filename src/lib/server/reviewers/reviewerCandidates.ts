import Users from '$lib/db/models/User';
import UserRoleAssignment from '$lib/db/models/UserRoleAssignment';
import { start_mongo } from '$lib/db/mongooseConnection';
import { hasReviewerCapability } from '$lib/server/authorization/reviewerCapability';
import { validateReviewerCanReviewPaper } from '$lib/server/reviewConflictOfInterest';
import { PUBLIC_USER_FIELDS } from '$lib/server/users/userProjection';

export const NOT_A_REVIEWER_MESSAGE = 'User does not have the reviewer role.';

/**
 * Users who may be invited to review a standalone paper (a paper without a
 * Hub; Hub papers use the Hub's own reviewer list).
 *
 * A candidate must hold the reviewer capability (the same rule that enables
 * reviewer settings and Stripe Connect payouts) and must not be an author,
 * co-author or submitter of the paper. Only public profile fields are
 * returned, because the list is sent to the browser.
 */
export async function loadReviewerCandidatesForPaper(paper: unknown) {
	await start_mongo();

	// Only users with an active role can hold the reviewer capability.
	const userIds = (await UserRoleAssignment.distinct('userId', {
		isActive: true,
		scopeType: { $in: ['global', 'hub'] }
	})) as string[];
	if (userIds.length === 0) return [];

	const users: any[] = await Users.find(
		{ $or: [{ id: { $in: userIds } }, { _id: { $in: userIds } }] },
		PUBLIC_USER_FIELDS
	).lean();

	const candidates = [];
	for (const user of users) {
		if (!validateReviewerCanReviewPaper(paper as any, user).allowed) continue;
		if (!(await hasReviewerCapability(user))) continue;
		candidates.push(user);
	}

	return candidates.sort((a, b) =>
		`${a.firstName ?? ''} ${a.lastName ?? ''}`.localeCompare(
			`${b.firstName ?? ''} ${b.lastName ?? ''}`
		)
	);
}
