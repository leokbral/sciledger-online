/**
 * How many reviewers must accept before a paper can be sent to review.
 * Shared by the server (which enforces it) and the negotiation page (which
 * shows the counter). The platform value comes from MIN_ACCEPTED_REVIEWERS.
 */

export const DEFAULT_MIN_ACCEPTED_REVIEWERS = 3;

/** A paper has at most three reviewer slots, so a higher minimum could never be met. */
export const MAX_MIN_ACCEPTED_REVIEWERS = 3;

type ReviewerResponse = { status?: unknown } | null | undefined;
type PaperWithResponses = { peer_review?: { responses?: ReviewerResponse[] | null } | null };

/** Reviewers who accepted (a completed review was accepted first). */
export function countAcceptedReviewers(paper: PaperWithResponses | null | undefined): number {
	return (paper?.peer_review?.responses ?? []).filter(
		(response) => response?.status === 'accepted' || response?.status === 'completed'
	).length;
}

export function hasEnoughAcceptedReviewers(
	paper: PaperWithResponses | null | undefined,
	minAccepted: number
): boolean {
	return countAcceptedReviewers(paper) >= minAccepted;
}

/** Parses a configured minimum; anything outside 1..3 falls back to the default. */
export function parseMinAcceptedReviewers(value: unknown): number {
	if (value === undefined || value === null || String(value).trim() === '') {
		return DEFAULT_MIN_ACCEPTED_REVIEWERS;
	}
	const parsed = Number(value);
	if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_MIN_ACCEPTED_REVIEWERS) {
		return DEFAULT_MIN_ACCEPTED_REVIEWERS;
	}
	return parsed;
}
