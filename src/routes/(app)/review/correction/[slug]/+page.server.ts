import Papers from '$lib/db/models/Paper';
import { isSuperAdmin } from '$lib/server/authorization/superAdmin';
import { recordAdminAuditEvent } from '$lib/server/authorization/adminAudit';
import Users from '$lib/db/models/User';
import { PUBLIC_USER_FIELDS } from '$lib/server/users/userProjection';
import { error, isHttpError, isRedirect, redirect } from '@sveltejs/kit';
import { start_mongo } from '$lib/db/mongo';
import {
	getEffectiveHubMemberForUser,
	resolveEffectiveHubRoles
} from '$lib/server/authorization/effectiveHubRoles';
import { can } from '$lib/server/authorization/authorizationService';
import { getUserIdAliases } from '$lib/server/authorization/roleResolver';
import { isPaperAuthor } from '$lib/server/papers/paperAccess';

// Type for MongoDB ObjectId
interface ObjectId {
	toString(): string;
	constructor: { name: string };
}

// Função sanitize para converter ObjectId e Date em strings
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

export async function load({ locals, params }) {
	if (!locals.user) redirect(302, `/login`);

	await start_mongo();

	try {
		const userId = locals.user.id;

		// Buscar paper pelo slug (ajuste se o campo correto for outro)
		const paperRaw = await Papers.findOne({ id: params.slug }, {})
			.populate('authors')
			.populate('mainAuthor')
			.populate('coAuthors')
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

		if (!paperRaw) {
			throw error(404, 'Paper not found');
		}

		// An author never reviews their own paper, even when they are also on the Hub's
		// team: they belong on the author view, which shows the reviews and takes the
		// corrections.
		if (isPaperAuthor(paperRaw, getUserIdAliases(locals.user))) {
			throw redirect(302, `/publish/corrections/${params.slug}`);
		}

		// Verificar permissões: revisor aceito, revisor do hub ou dono do hub
		const isReviewerAccepted = (paperRaw.peer_review?.responses ?? []).some((response: any) => {
			return (
				(response?.status === 'accepted' || response?.status === 'completed') &&
				matchesCurrentUser(response?.reviewerId, userId)
			);
		});

		const effectiveHubRoles =
			typeof paperRaw.hubId === 'object' && paperRaw.hubId
				? await resolveEffectiveHubRoles(paperRaw.hubId)
				: null;
		const currentUserHubMember = getEffectiveHubMemberForUser(effectiveHubRoles, locals.user);
		const isHubReviewer = currentUserHubMember?.canReview === true;
		const isHubOwner = currentUserHubMember?.primaryRoleKey === 'HubOwner';
		const isViceManager = currentUserHubMember?.canAssignReviewers === true;
		const isPlatformAdmin = await can(locals.user, 'rbac.manage');

		/**
		 * Super admin da plataforma: leitura.
		 *
		 * Distinto do `isPlatformAdmin` acima, que e `can(user, 'rbac.manage')` -- a
		 * permissao dos Admin comuns. O papel SuperAdmin existe separado justamente
		 * para que um Admin nao herde administracao de plataforma.
		 */
		const isSuperUser = await isSuperAdmin(locals.user);

		// Verificar se aceitou via ReviewQueue (novo sistema)
		const ReviewQueue = (await import('$lib/db/models/ReviewQueue')).default;
		const hasAcceptedViaQueue = await ReviewQueue.findOne({
			paperId: params.slug,
			reviewer: userId,
			status: 'accepted'
		}).lean();

		const canSubmitReview = isReviewerAccepted || Boolean(hasAcceptedViaQueue) || isHubReviewer;

		const canViewSubmittedReviews =
			!canSubmitReview && (isHubOwner || isViceManager || isPlatformAdmin || isSuperUser);

		if (!canSubmitReview && !canViewSubmittedReviews) {
			throw error(403, 'You do not have permission to view this paper');
		}

		const isSuperUserView =
			isSuperUser &&
			!isPlatformAdmin &&
			!isReviewerAccepted &&
			!hasAcceptedViaQueue &&
			!isHubOwner &&
			!isViceManager &&
			!isHubReviewer;

		if (isSuperUserView) {
			await recordAdminAuditEvent({
				actor: locals.user,
				action: 'admin.paper.view',
				resourceType: 'paper',
				resourceId: String(paperRaw.id ?? params.slug),
				metadata: { surface: 'paper.reviewer-corrections-view' }
			});
		}

		// Normalizar peer_review igual ao primeiro código
		const peer_review = paperRaw.peer_review
			? {
					reviewType: paperRaw.peer_review.reviewType,
					assignedReviewers: paperRaw.peer_review.assignedReviewers ?? [],
					responses: paperRaw.peer_review.responses ?? [],
					reviews: paperRaw.peer_review.reviews ?? [],
					averageScore: paperRaw.peer_review.averageScore ?? 0,
					reviewCount: paperRaw.peer_review.reviewCount ?? 0,
					reviewStatus: paperRaw.peer_review.reviewStatus ?? 'not_started'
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
			...paperRaw,
			peer_review
		};

		// Buscar usuários
		const usersRaw = await Users.find({}, PUBLIC_USER_FIELDS).lean().exec();

		// Sanitizar antes de retornar
		return {
			paper: sanitize(paper),
			user: sanitize(locals.user),
			users: sanitize(usersRaw),
			isHubOwner,
			/** O papel de plataforma foi o que abriu a porta: a tela avisa o usuario. */
			isSuperUserView,
			canSubmitReview,
			canViewSubmittedReviews,
			// Here canViewSubmittedReviews already means an editor who is not reviewing.
			canGeneratePdf: canViewSubmittedReviews
		};
	} catch (err) {
		// Redirects, 403 and 404 are answers, not failures.
		if (isRedirect(err) || isHttpError(err)) throw err;
		console.error('Error loading paper:', err);
		throw error(500, 'Internal Server Error');
	}
}

export const actions = {
	default: async ({ locals }) => {
		if (!locals.user) throw error(401, 'Unauthorized');
		return { success: true };
	}
};
