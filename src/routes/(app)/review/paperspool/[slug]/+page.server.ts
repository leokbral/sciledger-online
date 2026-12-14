import Papers from '$lib/db/models/Paper';
import { isSuperAdmin } from '$lib/server/authorization/superAdmin';
import { recordAdminAuditEvent } from '$lib/server/authorization/adminAudit';
import Users from '$lib/db/models/User';
import { PUBLIC_USER_FIELDS } from '$lib/server/users/userProjection';
import { error, redirect } from '@sveltejs/kit';
import {
	getEffectiveHubMemberForUser,
	resolveEffectiveHubRoles
} from '$lib/server/authorization/effectiveHubRoles';
import { hasReviewerCapability } from '$lib/server/authorization/reviewerCapability';
import {
	getReviewerPayoutOffer,
	isPayoutAccountReady
} from '$lib/server/payments/reviewerPayoutOffer';

export async function load({ locals, params }) {
	if (!locals.user) redirect(302, `/login`);

	const userId = locals.user.id;

	try {
		const paperRaw = await Papers.findOne({ id: params.slug })
			.populate('authors')
			.populate('mainAuthor')
			.populate('coAuthors')
			.populate('reviewers')
			.populate('hubId')
			.lean()
			.exec();

		if (!paperRaw) throw error(404, 'Paper não encontrado');

		// Verificar permissões: revisor do hub ou dono do hub
		let isHubReviewer = false;
		let isHubOwner = false;

		if (paperRaw.hubId && typeof paperRaw.hubId === 'object') {
			// Verificar se é revisor do hub - suporta IDs como objetos ou strings
			const effectiveHubRoles = await resolveEffectiveHubRoles(paperRaw.hubId);
			const currentUserHubMember = getEffectiveHubMemberForUser(effectiveHubRoles, locals.user);
			isHubReviewer = currentUserHubMember?.canReview === true;

			// Verificar se é dono do hub
			isHubOwner = currentUserHubMember?.primaryRoleKey === 'HubOwner';
		}

		// Verificar se aceitou via ReviewQueue (novo sistema)
		const ReviewQueue = (await import('$lib/db/models/ReviewQueue')).default;
		const hasAcceptedViaQueue = await ReviewQueue.findOne({
			paperId: params.slug,
			reviewer: userId,
			status: 'accepted'
		}).lean();

		// Para papers "reviewer assignment" sem hub, qualquer usuario com role efetiva de revisor pode ver
		const isOpenReviewer = !paperRaw.hubId && (await hasReviewerCapability(locals.user));

		// Super admin da plataforma: leitura, mesmo sem papel neste hub.
		const isSuperUser = await isSuperAdmin(locals.user);
		const isSuperUserView =
			isSuperUser && !isHubReviewer && !isHubOwner && !isOpenReviewer && !hasAcceptedViaQueue;

		if (!isHubReviewer && !isHubOwner && !isOpenReviewer && !hasAcceptedViaQueue && !isSuperUser) {
			throw error(403, 'You do not have permission to view this paper');
		}

		if (isSuperUserView) {
			await recordAdminAuditEvent({
				actor: locals.user,
				action: 'admin.paper.view',
				resourceType: 'paper',
				resourceId: String(paperRaw.id ?? params.slug),
				metadata: { surface: 'paper.editor-view' }
			});
		}

		// 🔧 Normaliza o campo peer_review (se existir)
		const peer_review = paperRaw.peer_review
			? {
					reviewType: paperRaw.peer_review.reviewType,
					assignedReviewers: paperRaw.peer_review.assignedReviewers ?? [],
					responses: (paperRaw.peer_review.responses ?? []).map((r: any) => ({
						reviewerId: r.reviewerId,
						status: r.status,
						responseDate: r.responseDate,
						_id: r._id?.toString?.() ?? undefined
					})),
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

		// Converter para JSON puro para evitar problemas de serialização com ObjectIds
		const paperData = JSON.parse(
			JSON.stringify({
				...paperRaw,
				peer_review
			})
		);

		const usersData = await Users.find({}, PUBLIC_USER_FIELDS).lean().exec();
		const users = JSON.parse(JSON.stringify(usersData));

		// What reviewing this paper pays, shown before the reviewer accepts.
		const [payoutOffer, payoutAccountReady] = await Promise.all([
			getReviewerPayoutOffer(String(paperRaw.id)),
			isPayoutAccountReady(userId)
		]);

		return {
			paper: paperData,
			payoutOffer,
			payoutAccountReady,
			/** O papel de plataforma foi o que abriu a porta: a tela avisa o usuario. */
			isSuperUserView,
			users
		};
	} catch (err: any) {
		console.error('[PapersPool] Error:', err);
		console.error('[PapersPool] Stack:', err?.stack);

		// Se já é um erro do SvelteKit, apenas repassa
		if (err?.status) throw err;

		// Caso contrário, cria um erro 500
		throw error(500, `Failed to load paper: ${err?.message || 'Unknown error'}`);
	}
}
