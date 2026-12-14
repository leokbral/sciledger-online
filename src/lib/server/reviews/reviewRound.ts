/**
 * The review round a submission belongs to comes from the stored paper only.
 * Trusting the round sent by the browser let a reviewer file a "final"
 * (round 2) review during round 1 and trigger the reviewer payout early.
 */

/** Paper statuses in which reviewers can submit a review. */
export const REVIEW_OPEN_STATUSES = ['in review', 'under final review'] as const;

export type ReviewRoundResolution =
	| { ok: true; round: number }
	| {
			ok: false;
			status: 409;
			code: 'review_not_open' | 'review_round_mismatch';
			error: string;
			currentRound: number;
	  };

export function currentReviewRound(paper: { reviewRound?: unknown } | null | undefined): number {
	const round = Number(paper?.reviewRound);
	return Number.isInteger(round) && round >= 1 ? round : 1;
}

/**
 * Resolves the round of a new review. `requestedRound` (what the page thinks
 * the round is) is never used as the round; when it disagrees with the paper
 * the page is stale, so the submission is refused instead of being filed
 * under a round the reviewer did not see.
 */
export function resolveSubmissionReviewRound(
	paper: { status?: unknown; reviewRound?: unknown } | null | undefined,
	requestedRound?: unknown
): ReviewRoundResolution {
	const round = currentReviewRound(paper);

	if (!REVIEW_OPEN_STATUSES.includes(String(paper?.status ?? '') as never)) {
		return {
			ok: false,
			status: 409,
			code: 'review_not_open',
			error: 'This paper is not open for review right now.',
			currentRound: round
		};
	}

	const requested = Number(requestedRound);
	if (requestedRound !== undefined && requestedRound !== null && requestedRound !== '') {
		if (!Number.isFinite(requested) || requested !== round) {
			return {
				ok: false,
				status: 409,
				code: 'review_round_mismatch',
				error: `This paper is now in review round ${round}. Reload the page before submitting.`,
				currentRound: round
			};
		}
	}

	return { ok: true, round };
}
