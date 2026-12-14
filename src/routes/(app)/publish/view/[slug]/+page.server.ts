import Papers from '$lib/db/models/Paper';
import { isSuperAdmin } from '$lib/server/authorization/superAdmin';
import { recordAdminAuditEvent } from '$lib/server/authorization/adminAudit';
import Users from '$lib/db/models/User';
import { PUBLIC_USER_FIELDS } from '$lib/server/users/userProjection';
import { error, redirect } from '@sveltejs/kit';
import { start_mongo } from '$lib/db/mongooseConnection';
import type { PageServerLoad, Actions } from './$types';
import {
	getEffectiveHubMemberForUser,
	resolveEffectiveHubRoles
} from '$lib/server/authorization/effectiveHubRoles';

// Type for MongoDB ObjectId
interface ObjectId {
	toString(): string;
	constructor: { name: string };
}

// ✅ Função de sanitização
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

export const load: PageServerLoad = async ({ locals, params }) => {
	if (!locals.user) redirect(302, `/login`);

	await start_mongo();

	const paperDoc = await Papers.findOne({ id: params.slug })
		.populate('authors')
		.populate('mainAuthor')
		.populate('coAuthors')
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
		.populate({
			path: 'hubId',
			match: { isLinkedToHub: true }
		})
		.lean()
		.exec();

	if (!paperDoc) {
		throw error(404, 'Paper not found');
	}

	const userId = locals.user.id;
	const paperStatus = paperDoc.status;

	// Verificar tipo de usuário
	const mainAuthorId =
		typeof paperDoc.mainAuthor === 'object'
			? paperDoc.mainAuthor._id || paperDoc.mainAuthor.id
			: paperDoc.mainAuthor;
	const correspondingAuthorId =
		typeof paperDoc.correspondingAuthor === 'object'
			? paperDoc.correspondingAuthor._id || paperDoc.correspondingAuthor.id
			: paperDoc.correspondingAuthor;
	const submittedById =
		typeof paperDoc.submittedBy === 'object'
			? paperDoc.submittedBy._id || paperDoc.submittedBy.id
			: paperDoc.submittedBy;

	const isMainAuthor = mainAuthorId?.toString() === userId;
	const isCorrespondingAuthor = correspondingAuthorId?.toString() === userId;
	const isSubmitter = submittedById?.toString() === userId;
	const isCoAuthor = paperDoc.coAuthors?.some((author: any) => {
		const authorId = typeof author === 'object' ? author._id || author.id : author;
		return authorId?.toString() === userId;
	});
	const isPaperAuthor = isMainAuthor || isCorrespondingAuthor || isSubmitter || isCoAuthor;

	// Verificar se é dono do hub ou revisor do hub
	const effectiveHubRoles =
		typeof paperDoc.hubId === 'object' && paperDoc.hubId
			? await resolveEffectiveHubRoles(paperDoc.hubId)
			: null;
	const currentUserHubMember = getEffectiveHubMemberForUser(effectiveHubRoles, locals.user);
	const isHubOwner = currentUserHubMember?.primaryRoleKey === 'HubOwner';
	const isHubVice = currentUserHubMember?.canAssignReviewers === true;
	const isHubReviewer = currentUserHubMember?.canReview === true;

	// Verificar se é revisor designado do paper
	const isReviewer = paperDoc.peer_review?.responses?.some(
		(r: any) => r.reviewerId === userId && (r.status === 'accepted' || r.status === 'completed')
	);

	// Esta rota é para papers em negotiation ou rejeitados - apenas hub owner/reviewer podem ver
	if (paperStatus === 'published') {
		// Se está publicado, redireciona para a rota published
		redirect(302, `/publish/published/${paperDoc.id}`);
	}

	/**
	 * O super admin da plataforma abre o paper em modo leitura.
	 *
	 * Sem isto, ele veria o paper na lista do hub e tomaria 403 ao clicar. E so
	 * leitura: `canViewCorrections` abaixo continua preso aos papeis do hub, e
	 * nenhuma acao desta rota foi liberada.
	 */
	const isPlatformAdmin = await isSuperAdmin(locals.user);
	const isPlatformAdminView =
		isPlatformAdmin && !isHubOwner && !isHubVice && !isHubReviewer && !isReviewer && !isPaperAuthor;

	// Verificar permissões - apenas hub owner, hub reviewer ou revisor designado podem ver
	if (!isHubOwner && !isHubVice && !isHubReviewer && !isReviewer && !isPlatformAdmin) {
		// Autores devem ver suas próprias rotas
		if (isPaperAuthor) {
			if (paperStatus === 'draft') {
				redirect(302, `/publish/edit/${paperDoc.id}`);
			} else if (paperStatus === 'reviewer assignment') {
				redirect(302, `/publish/reviewer-assignment/${paperDoc.id}`);
			} else if (paperStatus === 'in review') {
				redirect(302, `/publish/inreview/${paperDoc.id}`);
			} else if (paperStatus === 'needing corrections') {
				redirect(302, `/publish/corrections/${paperDoc.id}`);
			}
		}
		throw error(403, 'You do not have permission to view this paper');
	}

	if (isPlatformAdminView) {
		await recordAdminAuditEvent({
			actor: locals.user,
			action: 'admin.paper.view',
			resourceType: 'paper',
			resourceId: String(paperDoc.id ?? params.slug),
			metadata: { surface: 'paper.read-only-view' }
		});
	}

	const usersDoc = await Users.find({}, PUBLIC_USER_FIELDS).lean().exec();

	// ✅ Retornar versão sanitizada
	return {
		paper: sanitize(paperDoc),
		users: sanitize(usersDoc),
		user: sanitize(locals.user),
		canViewCorrections: isHubOwner || isHubVice,
		/** Hub editors and platform admins can render the manuscript PDF before publication. */
		canGeneratePdf: isHubOwner || isHubVice || isPlatformAdmin,
		/** Somente leitura: a tela usa isto para nao oferecer acoes editoriais. */
		isPlatformAdmin: isPlatformAdminView
	};
};

export const actions: Actions = {
	default: async ({ locals }) => {
		if (!locals.user) error(401);
		return { success: true };
	}
};
