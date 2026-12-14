import MessageFeeds from '$lib/db/models/MessageFeed.js';
import { isSuperAdmin } from '$lib/server/authorization/superAdmin';
import { recordAdminAuditEvent } from '$lib/server/authorization/adminAudit';
import Papers from '$lib/db/models/Paper';
import Users from '$lib/db/models/User';
import { PUBLIC_USER_FIELDS } from '$lib/server/users/userProjection';
import { error, redirect } from '@sveltejs/kit';
import {
	getEffectiveHubMemberForUser,
	resolveEffectiveHubRoles
} from '$lib/server/authorization/effectiveHubRoles';
import { can } from '$lib/server/authorization/authorizationService';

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

function matchesCurrentUser(value: unknown, userId: string): boolean {
	return getIdAliases(value).includes(String(userId));
}

function isPaperAuthor(paperDoc: Record<string, unknown>, userId: string): boolean {
	return (
		[paperDoc.submittedBy, paperDoc.mainAuthor, paperDoc.correspondingAuthor].some((value) =>
			matchesCurrentUser(value, userId)
		) ||
		(Array.isArray(paperDoc.coAuthors) &&
			paperDoc.coAuthors.some((value) => matchesCurrentUser(value, userId))) ||
		(Array.isArray(paperDoc.authors) &&
			paperDoc.authors.some((value) => matchesCurrentUser(value, userId)))
	);
}

type Sanitized<T> = T extends Date
	? string
	: T extends { toHexString(): string }
		? string
		: T extends readonly (infer U)[]
			? Sanitized<U>[]
			: T extends object
				? { [K in keyof T]: Sanitized<T[K]> }
				: T;

function sanitize<T>(obj: T): Sanitized<T> {
	if (obj === null || obj === undefined) {
		return obj as Sanitized<T>;
	}

	if (Array.isArray(obj)) {
		return obj.map((item) => sanitize(item)) as Sanitized<T>;
	}

	if (obj && typeof obj === 'object') {
		// Handle MongoDB ObjectId
		if (obj.constructor?.name === 'ObjectId' && typeof (obj as ObjectId).toString === 'function') {
			return (obj as ObjectId).toString() as Sanitized<T>;
		}

		// Handle Date objects
		if (obj instanceof Date) {
			return obj.toISOString() as Sanitized<T>;
		}

		// Handle regular objects
		const clean: Record<string, unknown> = {};
		for (const key in obj) {
			if (Object.prototype.hasOwnProperty.call(obj, key)) {
				const value = (obj as Record<string, unknown>)[key];
				clean[key] = sanitize(value);
			}
		}
		return clean as Sanitized<T>;
	}

	return obj as Sanitized<T>;
}

export async function load({ locals, params, url }) {
	if (!locals.user) throw redirect(302, `/login`);

	const id = params.slug;
	const userId = locals.user.id;
	const isSuperUser = await isSuperAdmin(locals.user);
	const isReviewerPreview = isSuperUser && url.searchParams.get('preview') === '1';

	// Normal review routes retain their status filter; super admin previews accept every stage.
	const paperDoc = await Papers.findOne(
		{
			id,
			...(isReviewerPreview ? {} : { status: { $in: ['reviewer assignment', 'in review'] } })
		},
		{}
	)
		.populate('authors')
		.populate('mainAuthor')
		.populate('coAuthors')
		.populate('submittedBy')
		.populate('hubId')
		.populate({
			path: 'peer_review.reviews',
			model: 'Review',
			options: { sort: { submissionDate: -1 } },
			populate: {
				path: 'reviewerId',
				model: 'User',
				select: 'firstName lastName username email roles isAdmin'
			}
		})
		.lean()
		.exec();

	if (!paperDoc) throw error(404, 'Paper not found');

	// Verificar se o usuário tem permissão para REVISAR este paper
	// Precisa ter aceitado revisar (estar nos responses com status 'accepted')
	const isReviewerAccepted = paperDoc.peer_review?.responses?.some(
		(r: any) =>
			matchesCurrentUser(r.reviewerId, userId) &&
			(r.status === 'accepted' || r.status === 'completed')
	);

	// Verificar se aceitou via ReviewQueue (novo sistema)
	const ReviewQueue = (await import('$lib/db/models/ReviewQueue')).default;
	const hasAcceptedViaQueue = await ReviewQueue.findOne({
		paperId: id,
		reviewer: userId,
		status: 'accepted'
	}).lean();

	// Dono do hub pode ver (mas não necessariamente revisar)
	const effectiveHubRoles =
		typeof paperDoc.hubId === 'object' && paperDoc.hubId
			? await resolveEffectiveHubRoles(paperDoc.hubId)
			: null;
	const currentUserHubMember = getEffectiveHubMemberForUser(effectiveHubRoles, locals.user);
	const isHubOwner = currentUserHubMember?.primaryRoleKey === 'HubOwner';
	const isHubReviewer = currentUserHubMember?.canReview === true;
	const isViceManager = currentUserHubMember?.canAssignReviewers === true;

	/**
	 * Super admin da plataforma: leitura.
	 *
	 * Distinto do `isPlatformAdmin` deste arquivo, que e `can(user, 'rbac.manage')`
	 * -- a permissao dos Admin comuns. O papel SuperAdmin foi criado separado
	 * justamente para que um Admin nao herdasse administracao de plataforma.
	 */
	const isPlatformAdmin = await can(locals.user, 'rbac.manage');

	const canViewSubmittedReviews =
		isPaperAuthor(paperDoc as Record<string, unknown>, userId) ||
		isPlatformAdmin ||
		isSuperUser ||
		isHubOwner ||
		isViceManager;

	const canSubmitReview =
		!isReviewerPreview &&
		!isPaperAuthor(paperDoc as Record<string, unknown>, userId) &&
		(isReviewerAccepted || Boolean(hasAcceptedViaQueue) || isHubReviewer);

	// Para REVISAR o paper: precisa ter aceitado (via responses OU ReviewQueue) OU ser dono do hub OU ser revisor do hub
	if (!canViewSubmittedReviews && !canSubmitReview) {
		throw error(403, 'You need to accept this review request before you can review this paper');
	}

	// Editors (not reviewing this paper) can generate the manuscript PDF on demand.
	const canGeneratePdf =
		!canSubmitReview && (isHubOwner || isViceManager || isPlatformAdmin || isSuperUser);

	const isSuperUserView =
		isSuperUser &&
		!isPlatformAdmin &&
		!isPaperAuthor(paperDoc as Record<string, unknown>, userId) &&
		!isReviewerAccepted &&
		!hasAcceptedViaQueue &&
		!isHubOwner &&
		!isViceManager &&
		!isHubReviewer;

	if (isSuperUserView || isReviewerPreview) {
		await recordAdminAuditEvent({
			actor: locals.user,
			action: 'admin.paper.view',
			resourceType: 'paper',
			resourceId: String(paperDoc.id ?? id),
			metadata: { surface: 'paper.reviewer-view' }
		});
	}

	// Mesmo se você quiser manter essa estrutura...
	const peerReview = paperDoc.peer_review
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
		peer_review: peerReview
	};

	const messageFeed = await MessageFeeds.findOne({ id: '597c84b3-d2a8-4fcc-950e-7ffff8739650' }, {})
		.populate('messages.sender')
		.lean()
		.exec();

	const users = await Users.find({}, PUBLIC_USER_FIELDS).lean().exec();

	// Buscar ReviewAssignments do revisor para obter deadlines customizados
	const ReviewAssignment = (await import('$lib/db/models/ReviewAssignment')).default;
	const reviewAssignments = await ReviewAssignment.find({
		reviewerId: userId,
		status: { $in: ['accepted', 'pending'] }
	})
		.lean()
		.exec();

	// Converter para formato serializável
	const serializedAssignments = reviewAssignments.map((a) => ({
		_id: a._id,
		id: a.id,
		paperId: a.paperId,
		reviewerId: a.reviewerId,
		status: a.status,
		deadline: a.deadline,
		hubId: a.hubId,
		assignedAt: a.assignedAt,
		acceptedAt: a.acceptedAt,
		updatedAt: a.updatedAt
	}));

	// ✅ Sanitize os dados antes de retornar
	return {
		id,
		user: sanitize(locals.user),
		paper: sanitize(paper),
		users: sanitize(users),
		messageFeed: sanitize(messageFeed),
		reviewAssignments: sanitize(serializedAssignments),
		isHubOwner: isHubOwner,
		canViewSubmittedReviews,
		/** O papel de plataforma foi o que abriu a porta: a tela avisa o usuario. */
		isSuperUserView,
		reviewerPreview: isReviewerPreview || isSuperUserView,
		canSubmitReview,
		canGeneratePdf
	};
}

export const actions = {
	default: async ({ locals }) => {
		if (!locals.user) error(401);
		return { success: true };
	}
};
