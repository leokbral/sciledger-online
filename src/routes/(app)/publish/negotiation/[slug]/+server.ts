import type { RequestHandler } from '@sveltejs/kit';
import { json } from '@sveltejs/kit';
import { start_mongo } from '$lib/db/mongooseConnection';
import Papers from '$lib/db/models/Paper';
import '$lib/db/models/User';
import Hubs from '$lib/db/models/Hub';
import { authorizeReviewerAssignment } from '$lib/server/authorization/authorizationService';
import { normalizeEntityId } from '$lib/server/authorization/roleResolver';
import {
	countAcceptedReviewers,
	hasEnoughAcceptedReviewers
} from '$lib/helpers/reviewerRequirements';
import { getMinAcceptedReviewers } from '$lib/server/reviewers/reviewerRequirementsConfig';
import {
	EditorialTransitionError,
	transitionPaperStatus
} from '$lib/server/authorization/editorialTransitionService';
import { normalizePaperCoverIds } from '$lib/utils/paperFileValidation';

/**
 * Loads the paper of the URL and checks that the signed-in user may manage its
 * reviewers (Hub editors, platform admins, or a standalone paper's authors).
 */
async function loadManageablePaper(paperId: string | undefined, user: any) {
	if (!user) {
		return { response: json({ error: 'User not authenticated' }, { status: 401 }) };
	}
	if (!paperId) {
		return { response: json({ error: 'Paper ID is required' }, { status: 400 }) };
	}

	const paper: any = await Papers.findOne({ $or: [{ id: paperId }, { _id: paperId }] })
		.lean()
		.exec();
	if (!paper) {
		return { response: json({ error: 'Paper not found' }, { status: 404 }) };
	}

	const authorization = await authorizeReviewerAssignment(user, paper);
	if (!authorization.allowed) {
		return {
			response: json(
				{ error: 'Insufficient permissions', reason: authorization.reason },
				{ status: 403 }
			)
		};
	}

	return { paper };
}

/**
 * Save Draft, Submit to Review and Hub linking on the negotiation page.
 *
 * Only the fields this page edits are written. Authorship, title, abstract,
 * keywords, the PDF and `peer_review` (reviewer responses, payouts) are
 * server-owned: the page sends the whole paper back, but those values are
 * ignored, so nobody can rewrite them through this route.
 */
export const POST: RequestHandler = async ({ request, locals, params }) => {
	await start_mongo();

	try {
		const user = locals.user;
		const body = await request.json().catch(() => null);
		if (!body || typeof body !== 'object') {
			return json({ error: 'Invalid request body' }, { status: 400 });
		}

		const paperId = params.slug;
		if (body.id && paperId && String(body.id) !== String(paperId)) {
			return json({ error: 'Paper ID does not match the URL' }, { status: 400 });
		}

		const loaded = await loadManageablePaper(paperId, user);
		if (loaded.response) return loaded.response;
		const existingPaper = loaded.paper;

		const previousStatus = String(existingPaper.status || '');
		const requestedStatus = String(body.status || previousStatus);
		const shouldSendToReview =
			previousStatus === 'reviewer assignment' && requestedStatus === 'in review';

		if (requestedStatus !== previousStatus && !shouldSendToReview) {
			return json(
				{ error: 'Status changes must use the editorial transition endpoints.' },
				{ status: 400 }
			);
		}

		// Count from the stored paper: the request body also carries peer_review.
		const minAcceptedReviewers = getMinAcceptedReviewers();
		if (shouldSendToReview && !hasEnoughAcceptedReviewers(existingPaper, minAcceptedReviewers)) {
			const acceptedReviewers = countAcceptedReviewers(existingPaper);
			return json(
				{
					error: `At least ${minAcceptedReviewers} reviewer(s) must accept before this paper can be sent to review. Currently ${acceptedReviewers} accepted.`,
					code: 'not_enough_reviewers',
					acceptedReviewers,
					minAcceptedReviewers
				},
				{ status: 409 }
			);
		}

		const update: Record<string, unknown> = { updatedAt: new Date().toISOString() };

		if (body.price !== undefined) {
			const price = Number(body.price);
			if (!Number.isFinite(price) || price < 0) {
				return json({ error: 'Price must be a number of 0 or more.' }, { status: 400 });
			}
			update.price = price;
		}

		if (body.paperPictures !== undefined) {
			update.paperPictures = normalizePaperCoverIds(body.paperPictures);
		}

		const hubIdProvided = Object.prototype.hasOwnProperty.call(body, 'hubId');
		const hubId = hubIdProvided ? (normalizeEntityId(body.hubId) ?? null) : undefined;
		if (hubIdProvided) {
			// Linking to a different Hub: it must exist and accept submissions.
			if (hubId && hubId !== normalizeEntityId(existingPaper.hubId)) {
				const hub = await Hubs.findOne({ $or: [{ id: hubId }, { _id: hubId }], status: 'open' })
					.select('_id')
					.lean()
					.exec();
				if (!hub) {
					return json({ error: 'Hub not found or not open for submissions.' }, { status: 400 });
				}
			}
			update.hubId = hubId;
			update.isLinkedToHub = !!hubId && body.isLinkedToHub === true;
		}

		let paper: any = await Papers.findOneAndUpdate(
			{ $or: [{ id: paperId }, { _id: paperId }] },
			{ $set: update },
			{ new: true, runValidators: true }
		)
			.lean()
			.exec();

		if (!paper) {
			return json({ error: 'Paper not found' }, { status: 404 });
		}

		if (shouldSendToReview) {
			paper = await transitionPaperStatus({
				user,
				paperId: String(paper.id || paper._id),
				action: 'paper.sendToReview',
				expectedStatus: previousStatus,
				metadata: {
					endpoint: '/publish/negotiation/[slug]'
				}
			});
		}

		// A newly linked Hub lists the paper among its submissions.
		if (hubId && update.isLinkedToHub === true) {
			await Hubs.findByIdAndUpdate(
				hubId,
				{ $addToSet: { submittedPapers: paper._id } },
				{ new: true }
			).exec();
		}

		return json({ paper }, { status: 201 });
	} catch (error) {
		if (error instanceof EditorialTransitionError) {
			return json(
				{
					error: error.message,
					code: error.code,
					currentStatus: error.currentStatus
				},
				{ status: error.status }
			);
		}
		console.error('Error saving paper negotiation:', error);
		return json({ error: 'Internal server error' }, { status: 500 });
	}
};

/** Replaces the paper's cover images. */
export const PUT: RequestHandler = async ({ request, params, locals }) => {
	await start_mongo();

	try {
		const loaded = await loadManageablePaper(params.slug, locals.user);
		if (loaded.response) return loaded.response;

		const { paperPictures } = await request.json().catch(() => ({}));
		const paper = await Papers.findOneAndUpdate(
			{ $or: [{ id: params.slug }, { _id: params.slug }] },
			{ $set: { paperPictures: normalizePaperCoverIds(paperPictures) } },
			{ new: true, runValidators: true }
		)
			.lean()
			.exec();

		if (!paper) {
			return json({ error: 'Paper not found' }, { status: 404 });
		}

		return json({ success: true, paper }, { status: 200 });
	} catch (error) {
		console.error('Error updating paper images:', error);
		return json({ error: 'Internal server error' }, { status: 500 });
	}
};

/** Removes one cover image from the paper. */
export const DELETE: RequestHandler = async ({ request, params, locals }) => {
	await start_mongo();

	try {
		const loaded = await loadManageablePaper(params.slug, locals.user);
		if (loaded.response) return loaded.response;

		const { imageId } = await request.json().catch(() => ({}));
		if (!imageId || typeof imageId !== 'string') {
			return json({ error: 'imageId is required' }, { status: 400 });
		}

		const paper = await Papers.findOneAndUpdate(
			{ $or: [{ id: params.slug }, { _id: params.slug }] },
			{ $pull: { paperPictures: imageId } },
			{ new: true, runValidators: true }
		)
			.lean()
			.exec();

		if (!paper) {
			return json({ error: 'Paper not found' }, { status: 404 });
		}

		return json({ success: true, paper }, { status: 200 });
	} catch (error) {
		console.error('Error deleting paper image:', error);
		return json({ error: 'Internal server error' }, { status: 500 });
	}
};

export const GET: RequestHandler = async () => {
	await start_mongo();

	try {
		const hubs = await Hubs.find({ status: 'open' })
			.select('id title type description cardUrl logoUrl status')
			.lean()
			.exec();

		return json({
			success: true,
			hubs
		});
	} catch (error) {
		console.error('Error fetching hubs:', error);
		return json(
			{
				success: false,
				message: 'Failed to fetch hubs'
			},
			{ status: 500 }
		);
	}
};
