import MessageFeeds from '$lib/db/models/MessageFeed.js';
import Papers from '$lib/db/models/Paper';
import Users from '$lib/db/models/User';
import { PUBLIC_USER_FIELDS } from '$lib/server/users/userProjection';
import { error, redirect } from '@sveltejs/kit';
import { isValidObjectId } from 'mongoose';
import {
	getEffectiveHubMemberForUser,
	resolveEffectiveHubRoles
} from '$lib/server/authorization/effectiveHubRoles';
import { getUserIdAliases } from '$lib/server/authorization/roleResolver';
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

// 🔧 Função de sanitização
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

	const id = params.slug;

	// Buscar o Paper baseado no ID
	let paperDoc = await Papers.findOne({ id }, {})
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

	if (!paperDoc && isValidObjectId(id)) {
		paperDoc = await Papers.findOne({ _id: id }, {})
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
	}

	if (!paperDoc) {
		throw error(404, 'Paper not found');
	}

	const isReviewerAccepted = (paperDoc.peer_review?.responses ?? []).some((response: any) => {
		return (
			(response?.status === 'accepted' || response?.status === 'completed') &&
			matchesCurrentUser(response?.reviewerId, locals.user as Record<string, unknown>)
		);
	});

	// Authorship comes first: an author who is also on the Hub's team (owner, editor,
	// reviewer) keeps the author view, with the reviews and the corrections upload.
	const isAuthor = isPaperAuthor(paperDoc, getUserIdAliases(locals.user));

	if (!isAuthor) {
		const hubData = typeof paperDoc.hubId === 'object' ? paperDoc.hubId : null;
		const effectiveHubRoles = hubData ? await resolveEffectiveHubRoles(hubData) : null;
		const currentUserHubMember = getEffectiveHubMemberForUser(effectiveHubRoles, locals.user);
		const isHubTeam =
			currentUserHubMember?.primaryRoleKey === 'HubOwner' ||
			currentUserHubMember?.canAssignReviewers === true ||
			currentUserHubMember?.canReview === true;

		if (isReviewerAccepted || isHubTeam) {
			throw redirect(302, `/review/correction/${id}`);
		}

		throw error(403, 'You do not have permission to view this paper');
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
		peer_review,
		correctionProgress:
			paperDoc.correctionProgress instanceof Map
				? Object.fromEntries(paperDoc.correctionProgress)
				: paperDoc.correctionProgress || {}
	};

	// Buscar o MessageFeed
	const messageFeedDoc = await MessageFeeds.findOne(
		{ id: '597c84b3-d2a8-4fcc-950e-7ffff8739650' },
		{}
	)
		.populate('messages.sender')
		.lean()
		.exec();

	const usersDoc = await Users.find({}, PUBLIC_USER_FIELDS).lean().exec();

	return {
		id,
		user: sanitize(locals.user),
		paper: sanitize(paper),
		users: sanitize(usersDoc),
		messageFeed: sanitize(messageFeedDoc)
	};
}

export const actions = {
	default: async ({ locals }) => {
		if (!locals.user) throw error(401, 'Unauthorized');
		return { success: true };
	}
};
