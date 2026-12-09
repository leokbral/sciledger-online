import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { processReviewerPayout } from '$lib/server/payments/reviewerPayoutService';

const SKIPPED_STATUS: Record<string, { status: number; error: string }> = {
	paper_not_found: { status: 404, error: 'Paper not found' },
	response_not_found: { status: 400, error: 'Reviewer response not found on paper' },
	final_review_not_found: {
		status: 400,
		error: 'No completed final review (round 2) found for this reviewer and paper'
	},
	payout_in_progress: { status: 409, error: 'A payout for this review is already being processed' }
};

/**
 * Lets a reviewer retry the payout of their own final review (for example
 * after finishing Stripe Connect onboarding). Payouts are normally triggered
 * automatically when the final review is submitted.
 */
export const POST: RequestHandler = async ({ request, locals }) => {
	const user = locals.user;
	if (!user) {
		return json({ error: 'User not authenticated' }, { status: 401 });
	}

	const body = await request.json().catch(() => ({}));
	const paperId = body?.paperId ? String(body.paperId) : '';
	const reviewerId = body?.reviewerId ? String(body.reviewerId) : user.id;

	if (!paperId) {
		return json({ error: 'Must provide `paperId`' }, { status: 400 });
	}
	if (reviewerId !== user.id) {
		return json({ error: 'You can only request payout for your own reviews' }, { status: 403 });
	}

	try {
		const outcome = await processReviewerPayout({ paperId, reviewerId, actorId: user.id });

		switch (outcome.status) {
			case 'paid':
				return json({
					success: true,
					message: outcome.alreadyPaid
						? 'Payout already processed for this review'
						: 'Reviewer payout processed successfully',
					paperId,
					reviewerId,
					amount: outcome.amountCents,
					currency: outcome.currency,
					transferId: outcome.transferId,
					paidAt: outcome.paidAt
				});
			case 'pending_connect':
				return json(
					{
						error: outcome.reason,
						requiresOnboarding: true,
						accountStatus: outcome.accountStatus
					},
					{ status: 400 }
				);
			case 'failed':
				return json({ error: `Failed to process payout: ${outcome.reason}` }, { status: 502 });
			case 'skipped': {
				const mapped = SKIPPED_STATUS[outcome.reason];
				return json({ error: mapped.error, code: outcome.reason }, { status: mapped.status });
			}
		}
	} catch (error: unknown) {
		console.error('Error processing reviewer payout:', error);
		const message = error instanceof Error ? error.message : 'Unknown error';
		return json({ error: `Failed to process payout: ${message}` }, { status: 500 });
	}
};
