type DateInput = string | number | Date | null | undefined;

/** The fields of a paper's peer_review.responses entry used for reviewer statistics. */
export interface ReviewerResponseTiming {
	reviewerId?: unknown;
	status?: string;
	/** Set when the reviewer accepts the invitation. */
	responseDate?: DateInput;
	/** Set when the reviewer submits the review. */
	completedAt?: DateInput;
}

export interface PaperWithReviewerResponses {
	peer_review?: { responses?: readonly ReviewerResponseTiming[] | null } | null;
}

export interface ReviewerActivity {
	/** Papers on which the reviewer completed at least one review. */
	totalReviewed: number;
	/** Average days from acceptance to submission; null when no completed review has valid dates. */
	averageReviewDays: number | null;
}

const DAY_MS = 1000 * 60 * 60 * 24;

function toTime(value: DateInput): number | null {
	if (value === null || value === undefined || value === '') return null;
	const time = new Date(value).getTime();
	return Number.isFinite(time) ? time : null;
}

/**
 * The reviewer's Personal Statistics, in one pass over the papers.
 *
 * A paper counts once however many completed responses it holds for this
 * reviewer. The average covers every completed response with valid dates, so a
 * review without dates still counts as reviewed but not towards the average.
 */
export function summarizeReviewerActivity(
	papers: readonly PaperWithReviewerResponses[] | null | undefined,
	reviewerIds: readonly string[]
): ReviewerActivity {
	const ids = new Set(reviewerIds.map(String));
	let totalReviewed = 0;
	let totalDays = 0;
	let timedReviews = 0;

	for (const paper of papers ?? []) {
		let reviewedThisPaper = false;

		for (const response of paper.peer_review?.responses ?? []) {
			if (response.status !== 'completed' || !ids.has(String(response.reviewerId))) continue;
			reviewedThisPaper = true;

			const start = toTime(response.responseDate);
			const end = toTime(response.completedAt);
			if (start === null || end === null || end < start) continue;
			totalDays += (end - start) / DAY_MS;
			timedReviews += 1;
		}

		if (reviewedThisPaper) totalReviewed += 1;
	}

	return {
		totalReviewed,
		averageReviewDays: timedReviews === 0 ? null : totalDays / timedReviews
	};
}
