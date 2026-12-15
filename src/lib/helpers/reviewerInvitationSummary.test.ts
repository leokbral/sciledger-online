import { describe, expect, it } from 'vitest';
import {
	countReviewerInvitations,
	summarizeReviewerInvitations,
	type ReviewerInvitationInput
} from './reviewerInvitationSummary';

const names: Record<string, string> = { r1: 'Ada Lovelace', r2: 'Alan Turing', r3: 'Grace Hopper' };
const nameOf = (id: string) => names[id] ?? 'Unknown reviewer';

describe('summarizeReviewerInvitations', () => {
	it('lists pending invitations, which never reach peer_review.responses', () => {
		const rows = summarizeReviewerInvitations(
			[{ reviewerId: 'r1', status: 'pending', invitedAt: '2026-12-15T10:00:00Z' }],
			nameOf
		);
		expect(rows).toEqual([
			{
				reviewerId: 'r1',
				reviewerName: 'Ada Lovelace',
				status: 'pending',
				invitedAt: '2026-12-15T10:00:00.000Z',
				respondedAt: null
			}
		]);
		expect(countReviewerInvitations(rows)).toEqual({
			pending: 1,
			accepted: 0,
			declined: 0,
			expired: 0
		});
	});

	it('keeps only the latest invitation per reviewer', () => {
		const invitations: ReviewerInvitationInput[] = [
			{ reviewerId: 'r1', status: 'declined', invitedAt: '2026-12-01T00:00:00Z' },
			{ reviewerId: 'r1', status: 'pending', invitedAt: '2026-12-10T00:00:00Z' },
			{ reviewer: 'r2', status: 'expired', invitedAt: '2026-12-05T00:00:00Z' }
		];
		const rows = summarizeReviewerInvitations(invitations, nameOf);

		expect(rows.map((row) => [row.reviewerId, row.status])).toEqual([
			['r1', 'pending'],
			['r2', 'expired']
		]);
		expect(countReviewerInvitations(rows)).toEqual({
			pending: 1,
			accepted: 0,
			declined: 0,
			expired: 1
		});
	});

	it('ignores duplicates, cancellations and invitations without a reviewer', () => {
		const rows = summarizeReviewerInvitations(
			[
				{ reviewerId: 'r1', status: 'duplicate', invitedAt: '2026-12-15T00:00:00Z' },
				{ reviewerId: 'r2', status: 'cancelled', invitedAt: '2026-12-15T00:00:00Z' },
				{ status: 'pending', invitedAt: '2026-12-15T00:00:00Z' },
				{ reviewerId: 'r3', status: 'declined', invitedAt: '2026-12-14T00:00:00Z' }
			],
			nameOf
		);
		expect(rows.map((row) => row.reviewerId)).toEqual(['r3']);
	});

	it('orders newest first and tolerates missing or invalid dates', () => {
		const rows = summarizeReviewerInvitations(
			[
				{ reviewerId: 'r1', status: 'accepted', invitedAt: '2026-12-01T00:00:00Z' },
				{ reviewerId: 'r2', status: 'pending', invitedAt: 'not a date' },
				{ reviewerId: 'r3', status: 'pending', invitedAt: '2026-12-10T00:00:00Z' }
			],
			nameOf
		);
		expect(rows.map((row) => row.reviewerId)).toEqual(['r3', 'r1', 'r2']);
		expect(rows[2].invitedAt).toBeNull();
	});

	it('handles no invitations at all', () => {
		expect(summarizeReviewerInvitations(undefined, nameOf)).toEqual([]);
		expect(countReviewerInvitations([])).toEqual({
			pending: 0,
			accepted: 0,
			declined: 0,
			expired: 0
		});
	});
});
