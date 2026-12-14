import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	paper: null as any,
	findOneAndUpdate: vi.fn(),
	distinct: vi.fn(),
	emitEvent: vi.fn()
}));

vi.mock('$lib/db/mongooseConnection', () => ({ start_mongo: vi.fn(async () => undefined) }));
vi.mock('$lib/db/models/Paper', () => ({
	default: { findOne: () => ({ select: () => ({ lean: async () => mocks.paper }) }) }
}));
vi.mock('$lib/db/models/PaymentAttempt', () => ({
	default: { findOneAndUpdate: mocks.findOneAndUpdate }
}));
vi.mock('$lib/db/models/UserRoleAssignment', () => ({ default: { distinct: mocks.distinct } }));
vi.mock('$lib/services/EventService', () => ({ emitEvent: mocks.emitEvent }));

import {
	PLATFORM_ADMIN_ROLE_KEYS,
	enforceRefundAfterPayoutPolicy,
	paidReviewerPayouts
} from './refundPolicyService';

const attempt = { id: 'attempt-1', paperId: 'paper-1', status: 'refunded' };

function charge(amountRefunded: number, refunded = true) {
	return { id: 'ch_1', amount_refunded: amountRefunded, refunded, currency: 'brl' } as any;
}

function paperWith(...payoutStatuses: string[]) {
	return {
		id: 'paper-1',
		title: 'Paper One',
		peer_review: {
			responses: payoutStatuses.map((payoutStatus, index) => ({
				reviewerId: `reviewer-${index + 1}`,
				payoutStatus,
				payoutAmount: 8000,
				payoutTransferId: payoutStatus === 'paid' ? `tr_${index + 1}` : undefined
			}))
		}
	};
}

beforeEach(() => {
	vi.clearAllMocks();
	mocks.paper = paperWith('paid', 'pending');
	mocks.findOneAndUpdate.mockResolvedValue({ id: 'attempt-1' });
	mocks.distinct.mockResolvedValue(['admin-1', 'admin-2']);
	mocks.emitEvent.mockResolvedValue({});
});

describe('paidReviewerPayouts', () => {
	it('lists only the payouts that were paid', () => {
		expect(paidReviewerPayouts(paperWith('paid', 'failed', 'paid'))).toEqual([
			{ reviewerId: 'reviewer-1', amountCents: 8000, transferId: 'tr_1' },
			{ reviewerId: 'reviewer-3', amountCents: 8000, transferId: 'tr_3' }
		]);
		expect(paidReviewerPayouts(null)).toEqual([]);
	});
});

describe('enforceRefundAfterPayoutPolicy', () => {
	it('ignores charges without a refund', async () => {
		const result = await enforceRefundAfterPayoutPolicy({ attempt, charge: charge(0, false) });

		expect(result).toEqual({ recorded: false, reason: 'no_refund' });
		expect(mocks.findOneAndUpdate).not.toHaveBeenCalled();
	});

	it('allows refunds while no reviewer has been paid', async () => {
		mocks.paper = paperWith('pending', 'failed');

		const result = await enforceRefundAfterPayoutPolicy({ attempt, charge: charge(40000) });

		expect(result).toEqual({ recorded: false, reason: 'no_paid_payout' });
		expect(mocks.findOneAndUpdate).not.toHaveBeenCalled();
		expect(mocks.emitEvent).not.toHaveBeenCalled();
	});

	it('records a refund after a payout on the attempt, once per refunded amount', async () => {
		const result = await enforceRefundAfterPayoutPolicy({
			attempt,
			charge: charge(40000),
			stripeEventId: 'evt_1'
		});

		expect(result).toEqual({ recorded: true });
		const [filter, update] = mocks.findOneAndUpdate.mock.calls[0];
		expect(filter).toEqual({
			id: 'attempt-1',
			$or: [
				{ 'metadata.refundAfterPayout': { $exists: false } },
				{ 'metadata.refundAfterPayout.amountRefunded': { $lt: 40000 } }
			]
		});
		expect(update.$set['metadata.refundAfterPayout']).toMatchObject({
			chargeId: 'ch_1',
			amountRefunded: 40000,
			fullyRefunded: true,
			paidOutCents: 8000,
			paidPayouts: [{ reviewerId: 'reviewer-1', amountCents: 8000, transferId: 'tr_1' }],
			stripeEventId: 'evt_1'
		});
	});

	it('notifies the platform admins', async () => {
		await enforceRefundAfterPayoutPolicy({ attempt, charge: charge(10000, false) });

		expect(mocks.distinct).toHaveBeenCalledWith('userId', {
			roleKey: { $in: PLATFORM_ADMIN_ROLE_KEYS },
			scopeType: 'global',
			isActive: true
		});
		expect(mocks.emitEvent).toHaveBeenCalledWith(
			expect.objectContaining({
				type: 'payment.refund_after_payout',
				recipients: ['admin-1', 'admin-2'],
				entityId: 'paper-1',
				metadata: expect.objectContaining({
					amount: 10000,
					paidOutCents: 8000,
					paidPayoutCount: 1,
					fullyRefunded: false,
					recipientRoles: { 'admin-1': 'admin', 'admin-2': 'admin' }
				})
			})
		);
	});

	it('does not notify twice for the same refund', async () => {
		mocks.findOneAndUpdate.mockResolvedValue(null);

		const result = await enforceRefundAfterPayoutPolicy({ attempt, charge: charge(40000) });

		expect(result).toEqual({ recorded: false, reason: 'already_recorded' });
		expect(mocks.emitEvent).not.toHaveBeenCalled();
	});

	it('keeps the record when the alert cannot be sent', async () => {
		const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
		mocks.emitEvent.mockRejectedValue(new Error('mail down'));

		const result = await enforceRefundAfterPayoutPolicy({ attempt, charge: charge(40000) });

		expect(result).toEqual({ recorded: true });
		expect(consoleError).toHaveBeenCalled();
		consoleError.mockRestore();
	});

	it('warns when there is no platform admin to notify', async () => {
		const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		mocks.distinct.mockResolvedValue([]);

		const result = await enforceRefundAfterPayoutPolicy({ attempt, charge: charge(40000) });

		expect(result).toEqual({ recorded: true });
		expect(mocks.emitEvent).not.toHaveBeenCalled();
		expect(consoleWarn).toHaveBeenCalled();
		consoleWarn.mockRestore();
	});
});
