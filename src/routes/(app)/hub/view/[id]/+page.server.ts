import { start_mongo } from '$lib/db/mongooseConnection';
import { error } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import Users from '$lib/db/models/User';
import { PUBLIC_USER_FIELDS } from '$lib/server/users/userProjection';
import Papers from '$lib/db/models/Paper';
import Hubs from '$lib/db/models/Hub';
import Invitation from '$lib/db/models/Invitation';
import PaperReviewInvitation from '$lib/db/models/PaperReviewInvitation';
import Role from '$lib/db/models/Role';
import UserRoleAssignment from '$lib/db/models/UserRoleAssignment';
import { sanitizePaper } from '$lib/helpers/sanitizePaper';
import { authorize } from '$lib/server/authorization/authorizationService';
import {
	getEffectiveHubMemberForUser,
	resolveEffectiveHubRoles
} from '$lib/server/authorization/effectiveHubRoles';
import { serializeReviewInvitations } from '$lib/server/reviewInvitations';
import { isSuperAdmin } from '$lib/server/authorization/superAdmin';
import { recordAdminAuditEvent } from '$lib/server/authorization/adminAudit';
import { loadPublicHub } from '$lib/server/publicHubs';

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

function matchesUser(value: unknown, userId: string): boolean {
	return getIdAliases(value).includes(String(userId));
}

export const load: PageServerLoad = async ({ params, locals, url }) => {
	if (!locals.user || url.searchParams.get('public') === '1') {
		return loadPublicHub(params.id);
	}

	await start_mongo();
	const isPlatformAdmin = await isSuperAdmin(locals.user);

	const fetchHub = async () => {
		const hub = await Hubs.findById(params.id).lean();

		if (!hub) {
			throw error(404, 'Hub not found');
		}

		return hub;
	};

	const fetchUsers = async () => {
		const users = await Users.find({}, PUBLIC_USER_FIELDS).lean().exec();
		return users;
	};

	const fetchPapers = async (canViewAllHubPapers: boolean) => {
		let paperQuery;

		if (canViewAllHubPapers) {
			// Super admins can inspect every stage, including drafts linked to this Hub.
			paperQuery = {
				hubId: params.id,
				...(isPlatformAdmin ? {} : { status: { $ne: 'draft' } })
			};
		} else {
			// Reviewers and authors only see papers they are involved in (plus published ones).
			// Review assignments exclude drafts and papers declined by the Hub.
			paperQuery = {
				hubId: params.id,
				$or: [
					{ status: 'published' },
					{
						status: { $nin: ['draft', 'rejected'] },
						rejectedByHub: { $ne: true },
						$or: [
							{ reviewers: { $in: [locals.user.id] } },
							{
								'peer_review.responses': {
									$elemMatch: {
										reviewerId: locals.user.id,
										status: { $in: ['accepted', 'completed'] }
									}
								}
							}
						]
					},
					{
						status: { $ne: 'published' },
						$or: [
							{ mainAuthor: locals.user.id },
							{ correspondingAuthor: locals.user.id },
							{ coAuthors: { $in: [locals.user.id] } },
							{ submittedBy: locals.user.id }
						]
					}
				]
			};
		}

		const papersRaw = await Papers.find(paperQuery)
			.populate('mainAuthor')
			.populate('coAuthors')
			.populate('submittedBy')
			.populate('reviewers')
			.lean()
			.exec();

		// Normalizar peer_review para evitar erro de serialização
		const reviewerLookupIds = [
			...new Set(
				papersRaw
					.flatMap((paper) => [
						...(paper.reviewers ?? []),
						...(paper.peer_review?.assignedReviewers ?? []),
						...(paper.peer_review?.responses ?? []).map(
							(response: { reviewerId?: unknown }) => response?.reviewerId
						),
						...(paper.reviewSlots ?? []).map((slot: { reviewerId?: unknown }) => slot?.reviewerId)
					])
					.flatMap(getIdAliases)
			)
		];
		const reviewerUsers =
			reviewerLookupIds.length > 0
				? await Users.find({
						$or: [{ _id: { $in: reviewerLookupIds } }, { id: { $in: reviewerLookupIds } }]
					})
						.select('id _id firstName lastName username email profilePictureUrl profilePicture')
						.lean()
						.exec()
				: [];
		const reviewerUsersByAlias = new Map<string, unknown>();
		for (const reviewerUser of reviewerUsers) {
			for (const alias of getIdAliases(reviewerUser)) {
				reviewerUsersByAlias.set(alias, reviewerUser);
			}
		}

		const resolveReviewerRef = (value: unknown) => {
			return (
				getIdAliases(value)
					.map((alias) => reviewerUsersByAlias.get(alias))
					.find(Boolean) ?? value
			);
		};

		const buildPaperReviewers = (paper: {
			reviewers?: unknown[];
			peer_review?: {
				assignedReviewers?: unknown[];
				responses?: Array<{ reviewerId?: unknown; status?: unknown }>;
			};
			reviewSlots?: Array<{ reviewerId?: unknown; status?: unknown }>;
		}) => {
			const reviewers: unknown[] = [];
			const seenAliases = new Set<string>();
			const addReviewer = (value: unknown) => {
				const aliases = getIdAliases(value);
				if (aliases.length === 0 || aliases.some((alias) => seenAliases.has(alias))) return;
				aliases.forEach((alias) => seenAliases.add(alias));
				reviewers.push(resolveReviewerRef(value));
			};

			(paper.reviewers ?? []).forEach(addReviewer);
			(paper.peer_review?.assignedReviewers ?? []).forEach(addReviewer);
			(paper.peer_review?.responses ?? [])
				.filter((response) => ['accepted', 'completed'].includes(String(response?.status)))
				.forEach((response) => addReviewer(response?.reviewerId));
			(paper.reviewSlots ?? [])
				.filter((slot) => slot?.status === 'occupied')
				.forEach((slot) => addReviewer(slot?.reviewerId));

			return reviewers;
		};

		const papers = papersRaw.map((paper) => {
			const peer_review = paper.peer_review
				? {
						reviewType: paper.peer_review.reviewType,
						assignedReviewers: paper.peer_review.assignedReviewers ?? [],
						responses: paper.peer_review.responses ?? [],
						reviews: paper.peer_review.reviews ?? [],
						averageScore: paper.peer_review.averageScore ?? 0,
						reviewCount: paper.peer_review.reviewCount ?? 0,
						reviewStatus: paper.peer_review.reviewStatus ?? 'not_started'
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

			// Marcar se o usuário é revisor deste paper (está no campo reviewers)
			// reviewers pode conter objetos populados ou strings
			const reviewerIds = paper.reviewers?.flatMap((reviewer: any) => getIdAliases(reviewer)) || [];
			const isAcceptedForReview =
				reviewerIds.includes(locals.user.id) ||
				(paper.peer_review?.responses ?? []).some((response: any) => {
					return (
						matchesUser(response?.reviewerId, locals.user.id) &&
						(response?.status === 'accepted' || response?.status === 'completed')
					);
				});

			return {
				...paper,
				reviewers: buildPaperReviewers(paper),
				peer_review,
				isAcceptedForReview
			};
		});

		// Sanitize to remove non-serializable subdocument fields
		const sanitizedPapers = papers.map(sanitizePaper);
		return sanitizedPapers;
	};

	try {
		const hubData = await fetchHub();
		const effectiveHubRoles = await resolveEffectiveHubRoles(hubData);
		const currentUserHubMember = getEffectiveHubMemberForUser(effectiveHubRoles, locals.user);
		const assignmentAuthorization = await authorize(locals.user, 'paper.assignReviewers', {
			hub: hubData
		});
		const canManageEditorialFlow = assignmentAuthorization.allowed;

		/**
		 * O super admin da plataforma enxerga todos os papers do hub, inclusive
		 * rascunhos, mesmo sem papel neste hub.
		 *
		 * Deliberadamente SEPARADO de `canManageEditorialFlow`: aquele continua sendo
		 * a unica chave das acoes de escrita (designar revisor, decisao editorial,
		 * gestao de membros e papeis), e nao muda aqui. O super admin e so leitura,
		 * como o resto da area de administracao da plataforma.
		 */
		const canViewAllHubPapers = canManageEditorialFlow || isPlatformAdmin;

		const usersData = await fetchUsers();
		// Only editorial roles see every Hub paper; a Reviewer role alone does not.
		const papersData = await fetchPapers(canViewAllHubPapers);

		// Um super admin lendo os papers de um hub do qual nao e membro deixa rastro,
		// pelo mesmo caminho das demais leituras administrativas. So registra quando
		// e o papel de plataforma que abriu o acesso, nao quando a pessoa e da equipe
		// do hub por direito proprio.
		if (isPlatformAdmin && !canManageEditorialFlow) {
			await recordAdminAuditEvent({
				actor: locals.user,
				action: 'admin.hub.view',
				resourceType: 'hub',
				resourceId: String(params.id),
				metadata: { surface: 'hub.workspace', papersReturned: papersData.length }
			});
		}
		const hubId = getIdAliases(hubData)[0] || params.id;
		const roleManagementAuthorization = await authorize(locals.user, 'hub.manageRoles', {
			hub: hubData
		});
		const memberRoleAssignments = await UserRoleAssignment.find({
			scopeType: 'hub',
			scopeId: hubId,
			isActive: true
		})
			.select('id _id userId roleKey scopeType scopeId isActive')
			.lean();
		const memberRoleDefinitions = await Role.find({
			scopeType: 'hub',
			scopeId: hubId,
			isActive: true
		})
			.select('key name priority')
			.lean();

		// Buscar ReviewAssignments para este hub (apenas para manager do hub)
		const isCreator = currentUserHubMember?.primaryRoleKey === 'HubOwner';
		const isViceManager = currentUserHubMember?.primaryRoleKey === 'EditorChief';
		const isHubManager = canManageEditorialFlow;
		let reviewAssignments: any[] = [];
		let pendingPaperInvitations: Array<{ paperId: string; reviewerId: string }> = [];

		if (isHubManager) {
			const ReviewAssignment = (await import('$lib/db/models/ReviewAssignment')).default;
			const assignmentsRaw = await ReviewAssignment.find({
				hubId: params.id,
				status: { $in: ['accepted', 'pending'] }
			})
				.populate('reviewerId')
				.lean()
				.exec();

			// Converter para formato serializável (evitar objetos populados)
			reviewAssignments = assignmentsRaw.map((ra: any) => ({
				_id: ra._id,
				id: ra.id,
				paperId: ra.paperId,
				reviewerId:
					typeof ra.reviewerId === 'object'
						? ra.reviewerId?._id || ra.reviewerId?.id
						: ra.reviewerId,
				status: ra.status,
				deadline: ra.deadline,
				hubId: ra.hubId,
				assignedAt: ra.assignedAt,
				acceptedAt: ra.acceptedAt,
				updatedAt: ra.updatedAt
			}));

			const pendingInvitesRaw = await PaperReviewInvitation.find({
				hubId: params.id,
				status: 'pending'
			})
				.select('paper paperId reviewer reviewerId')
				.lean();

			pendingPaperInvitations = pendingInvitesRaw
				.map((invite: any) => ({
					paperId: String(invite?.paperId || invite?.paper || '').trim(),
					reviewerId: String(invite?.reviewerId || invite?.reviewer || '').trim()
				}))
				.filter((invite) => invite.paperId && invite.reviewerId);
		}

		// Buscar convites pendentes para o usuário neste hub
		let hubInvitations = [];
		let paperReviewInvitations = [];

		// Hub invitations
		const hubInvitesRaw = await Invitation.find({
			reviewer: locals.user.id,
			hubId: params.id,
			status: 'pending'
		})
			.populate({
				path: 'hubId',
				select: 'title type description logoUrl'
			})
			.lean();

		hubInvitations = hubInvitesRaw.map((inv: any) => ({
			_id: String(inv._id),
			hubId: typeof inv.hubId === 'object' ? inv.hubId : null,
			role: inv.role || 'reviewer',
			status: inv.status,
			createdAt: inv.createdAt
		}));

		// Paper review invitations for papers in this hub
		const userAliases = getIdAliases(locals.user);
		const paperReviewInvitesRaw = await PaperReviewInvitation.find({
			$or: [{ reviewerId: { $in: userAliases } }, { reviewer: { $in: userAliases } }],
			hubId: params.id,
			status: 'pending'
		})
			.populate({
				path: 'paper',
				select: 'title hubId'
			})
			.lean();

		const serializedPaperReviewInvites = await serializeReviewInvitations(
			paperReviewInvitesRaw as any[]
		);
		paperReviewInvitations = serializedPaperReviewInvites
			.filter((inv) => inv.paper) // Filter out invites for deleted papers
			.map((inv) => ({
				_id: String(inv._id),
				paperId: typeof inv.paper === 'object' ? inv.paper : null,
				invitedBy: inv.invitedBy.user,
				invitedByRole: inv.invitedBy.roleLabel,
				status: inv.status,
				createdAt: inv.createdAt
			}));

		return {
			hub: hubData,
			users: usersData,
			papers: papersData,
			isCreator,
			isViceManager,
			isHubManager,
			/** So habilita a persona de leitura no seletor; nao libera acao nenhuma. */
			isPlatformAdmin,
			isHubReviewer: currentUserHubMember?.canReview === true,
			canManageRoles: roleManagementAuthorization.allowed,
			currentUserHubMember,
			effectiveHubMembers: effectiveHubRoles.members,
			effectiveReviewers: effectiveHubRoles.reviewers,
			memberRoleAssignments: memberRoleAssignments.map((assignment: any) => ({
				id: String(assignment.id || ''),
				_id: String(assignment._id || ''),
				userId: String(assignment.userId || ''),
				roleKey: String(assignment.roleKey || ''),
				scopeType: assignment.scopeType,
				scopeId: assignment.scopeId ? String(assignment.scopeId) : null,
				isActive: assignment.isActive !== false
			})),
			memberRoleDefinitions: memberRoleDefinitions.map((role: any) => ({
				key: String(role.key || ''),
				name: String(role.name || role.key || ''),
				priority: typeof role.priority === 'number' ? role.priority : null
			})),
			reviewAssignments: reviewAssignments,
			pendingPaperInvitations,
			hubInvitations: hubInvitations,
			paperReviewInvitations: paperReviewInvitations
		};
	} catch (e) {
		console.error('Error loading data:', e);
		throw error(500, 'Error loading page data');
	}
};
