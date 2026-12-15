/**
 * What the author sees about the reviewers they invited to a paper.
 *
 * Invitations live in the paperreviewinvitations collection; a reviewer only
 * appears in the paper's peer_review.responses once they accept. Counting the
 * responses therefore never showed pending or declined invitations, which is
 * why this summary reads the invitations themselves.
 */

/** Statuses that describe an invitation the author made; duplicates and cancellations do not. */
export const VISIBLE_INVITATION_STATUSES = ['pending', 'accepted', 'declined', 'expired'] as const;

export type VisibleInvitationStatus = (typeof VISIBLE_INVITATION_STATUSES)[number];

export type ReviewerInvitationInput = {
	reviewerId?: unknown;
	reviewer?: unknown;
	status?: string | null;
	invitedAt?: string | Date | null;
	respondedAt?: string | Date | null;
};

export type ReviewerInvitationRow = {
	reviewerId: string;
	reviewerName: string;
	status: VisibleInvitationStatus;
	invitedAt: string | null;
	respondedAt: string | null;
};

export type ReviewerInvitationCounts = Record<VisibleInvitationStatus, number>;

function isVisibleStatus(status: unknown): status is VisibleInvitationStatus {
	return (VISIBLE_INVITATION_STATUSES as readonly unknown[]).includes(status);
}

function toIso(value: string | Date | null | undefined): string | null {
	if (!value) return null;
	const time = new Date(value).getTime();
	return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

/**
 * One row per reviewer: their most recent invitation, so a reviewer invited
 * again after declining or expiring is counted once, by where they stand now.
 * Rows are ordered newest first.
 */
export function summarizeReviewerInvitations(
	invitations: readonly ReviewerInvitationInput[] | null | undefined,
	nameOf: (reviewerId: string) => string
): ReviewerInvitationRow[] {
	const latest = new Map<string, ReviewerInvitationRow>();

	for (const invitation of invitations ?? []) {
		if (!isVisibleStatus(invitation.status)) continue;
		const reviewerId = String(invitation.reviewerId || invitation.reviewer || '').trim();
		if (!reviewerId) continue;

		const row: ReviewerInvitationRow = {
			reviewerId,
			reviewerName: nameOf(reviewerId),
			status: invitation.status,
			invitedAt: toIso(invitation.invitedAt),
			respondedAt: toIso(invitation.respondedAt)
		};
		const current = latest.get(reviewerId);
		if (!current || (row.invitedAt ?? '') > (current.invitedAt ?? '')) {
			latest.set(reviewerId, row);
		}
	}

	return [...latest.values()].sort((a, b) => (b.invitedAt ?? '').localeCompare(a.invitedAt ?? ''));
}

export function countReviewerInvitations(
	rows: readonly ReviewerInvitationRow[]
): ReviewerInvitationCounts {
	const counts: ReviewerInvitationCounts = { pending: 0, accepted: 0, declined: 0, expired: 0 };
	for (const row of rows) counts[row.status] += 1;
	return counts;
}
