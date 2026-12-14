import type { PageServerLoad } from './$types';
import type { Notification } from '$lib/types/Notification';
import Invitation from '$lib/db/models/Invitation';
import PaperReviewInvitation from '$lib/db/models/PaperReviewInvitation';
import { resolveUserIdentifiers } from '$lib/helpers/userIdentifiers';
import { start_mongo } from '$lib/db/mongooseConnection';
import { serializeReviewInvitations } from '$lib/server/reviewInvitations';
import {
	getReviewerPayoutOffers,
	isPayoutAccountReady
} from '$lib/server/payments/reviewerPayoutOffer';

export const load: PageServerLoad = async ({ parent, locals }) => {
	await start_mongo();

	// Pegar os dados do layout pai que já carrega as notificações
	const { notifications } = await parent();

	// Buscar convites de hub pendentes do usuário
	let hubInvitations: any[] = [];
	let paperReviewInvitations: any[] = [];
	let payoutAccountReady = false;

	if (locals.user) {
		const { aliases: userAliases } = await resolveUserIdentifiers(locals.user);
		const reviewerQueryIds = userAliases.length > 0 ? userAliases : [locals.user.id];

		hubInvitations = await Invitation.find({
			reviewer: { $in: reviewerQueryIds },
			status: 'pending'
		})
			.populate({
				path: 'hubId',
				select: 'title type description logoUrl createdBy'
			})
			.lean();

		// Buscar convites de revisão de papers pendentes
		const paperReviewInvitationsRaw = await PaperReviewInvitation.find({
			$or: [{ reviewerId: { $in: reviewerQueryIds } }, { reviewer: { $in: reviewerQueryIds } }],
			status: 'pending'
		})
			.populate({
				path: 'paper',
				select: 'id title abstract authors'
			})
			.populate({
				path: 'hubId',
				select: 'title'
			})
			.lean();
		const serializedPaperReviewInvitations =
			await serializeReviewInvitations(paperReviewInvitationsRaw);
		// What each paper pays its reviewers, shown before they accept.
		const payoutOffers = await getReviewerPayoutOffers(
			serializedPaperReviewInvitations.map((invite) => invite.paperId)
		);
		payoutAccountReady = await isPayoutAccountReady(locals.user.id);
		paperReviewInvitations = serializedPaperReviewInvitations.map((invite) => ({
			...invite,
			invitedBy: invite.invitedBy.user,
			invitedByRole: invite.invitedBy.roleLabel,
			payoutOffer: payoutOffers.get(String(invite.paperId)) ?? null
		}));
	}

	return {
		notifications: notifications as Notification[],
		hubInvitations: hubInvitations,
		paperReviewInvitations: paperReviewInvitations,
		payoutAccountReady
	};
};
