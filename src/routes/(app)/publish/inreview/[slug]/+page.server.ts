import Papers from '$lib/db/models/Paper';
import Users from '$lib/db/models/User';
import { PUBLIC_USER_FIELDS } from '$lib/server/users/userProjection';
import '$lib/db/models/Review'; // ensure Review schema is registered for populate
import { error, redirect } from '@sveltejs/kit';
import { start_mongo } from '$lib/db/mongooseConnection';
import {
	getEffectiveHubMemberForUser,
	resolveEffectiveHubRoles
} from '$lib/server/authorization/effectiveHubRoles';
import { getUserIdAliases } from '$lib/server/authorization/roleResolver';
import { isSuperAdmin } from '$lib/server/authorization/superAdmin';
import { isPaperAuthor } from '$lib/server/papers/paperAccess';

// Type for MongoDB ObjectId
interface ObjectId {
	toString(): string;
	constructor: { name: string };
}

function getIdAliases(value: unknown): string[] {
	if (!value) return [];

	if (typeof value === 'string') {
		return [String(value)];
	}

	if (typeof value !== 'object') {
		return [];
	}

	const candidate = value as {
		id?: unknown;
		_id?: unknown;
		toString?: () => string;
	};

	const aliases = [candidate.id, candidate._id].filter(Boolean).map((alias) => String(alias));

	const stringified = candidate.toString?.();
	if (stringified && stringified !== '[object Object]') {
		aliases.push(String(stringified));
	}

	return Array.from(new Set(aliases));
}

function matchesCurrentUser(value: unknown, currentUser: Record<string, unknown>): boolean {
	const userAliases = new Set(getIdAliases(currentUser));
	return getIdAliases(value).some((alias) => userAliases.has(alias));
}

// Função de sanitização
function sanitize(obj: unknown): unknown {
	if (obj === null || obj === undefined) {
		return obj;
	}

	if (Array.isArray(obj)) {
		return obj.map(sanitize);
	}

	if (obj && typeof obj === 'object') {
		// Handle MongoDB ObjectId
		if (obj.constructor?.name === 'ObjectId' && typeof (obj as ObjectId).toString === 'function') {
			return (obj as ObjectId).toString();
		}

		// Handle Date objects
		if (obj instanceof Date) {
			return obj.toISOString();
		}

		// Handle regular objects
		const clean: Record<string, unknown> = {};
		for (const key in obj) {
			if (Object.prototype.hasOwnProperty.call(obj, key)) {
				const value = (obj as Record<string, unknown>)[key];
				clean[key] = sanitize(value);
			}
		}
		return clean;
	}

	return obj;
}

export async function load({ locals, params }) {
	if (!locals.user) throw redirect(302, `/login`);

	await start_mongo();

	const paperDoc = await Papers.findOne({ id: params.slug }, {})
		.populate('authors')
		.populate('mainAuthor')
		.populate('coAuthors')
		.populate('hubId')
		.populate({
			path: 'peer_review.reviews',
			populate: {
				path: 'reviewerId',
				model: 'User'
			}
		})
		.lean()
		.exec();

	if (!paperDoc) {
		throw error(404, 'Paper not found');
	}

	const isReviewerAccepted = (paperDoc.peer_review?.responses ?? []).some((response: any) => {
		return (
			(response?.status === 'accepted' || response?.status === 'completed') &&
			matchesCurrentUser(response?.reviewerId, locals.user as Record<string, unknown>)
		);
	});

	const inCorrections =
		paperDoc.status === 'needing corrections' || paperDoc.status === 'under correction';

	// This is the authors' page, and it shows the reviews received so far. Authorship
	// comes first: an author who is also on the Hub's team keeps this view. Everyone
	// else with a role on the paper goes to the review pages; nobody else gets in.
	if (!isPaperAuthor(paperDoc, getUserIdAliases(locals.user))) {
		const hubData = typeof paperDoc.hubId === 'object' ? paperDoc.hubId : null;
		const effectiveHubRoles = hubData ? await resolveEffectiveHubRoles(hubData) : null;
		const currentUserHubMember = getEffectiveHubMemberForUser(effectiveHubRoles, locals.user);
		const isHubTeam =
			currentUserHubMember?.primaryRoleKey === 'HubOwner' ||
			currentUserHubMember?.canAssignReviewers === true ||
			currentUserHubMember?.canReview === true;

		if (isReviewerAccepted || isHubTeam || (await isSuperAdmin(locals.user))) {
			throw redirect(
				302,
				inCorrections ? `/review/correction/${params.slug}` : `/review/inreview/${params.slug}`
			);
		}

		throw error(403, 'You do not have permission to view this paper');
	}

	if (inCorrections) {
		throw redirect(302, `/publish/corrections/${params.slug}`);
	}

	// Normalizar peer_review
	const peer_review = paperDoc.peer_review
		? {
				reviewType: paperDoc.peer_review.reviewType,
				assignedReviewers: paperDoc.peer_review.assignedReviewers ?? [],
				responses: paperDoc.peer_review.responses ?? [],
				reviews: paperDoc.peer_review.reviews ?? [],
				averageScore: paperDoc.peer_review.averageScore ?? 0,
				reviewCount: paperDoc.peer_review.reviewCount ?? 0,
				reviewStatus: paperDoc.peer_review.reviewStatus ?? 'not_started'
			}
		: {
				reviewType: 'open',
				assignedReviewers: [],
				responses: [],
				reviews: [],
				averageScore: 0,
				reviewCount: 0,
				reviewStatus: 'not_started'
			};

	const paper = {
		...paperDoc,
		peer_review
	};

	const usersDoc = await Users.find({}, PUBLIC_USER_FIELDS).lean().exec();

	return {
		paper: sanitize(paper),
		users: sanitize(usersDoc)
	};
}

export const actions = {
	default: async ({ locals }) => {
		if (!locals.user) error(401);
		return { success: true };
	}
};
