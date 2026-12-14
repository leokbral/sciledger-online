import { describe, expect, it } from 'vitest';
import type { EventTemplateContext } from '$lib/types/EventService';
import { getEventEmailTemplate, getEventNotificationTemplate } from './templates';
import './editorialEventTemplates';

function context(metadata: Record<string, unknown>): EventTemplateContext {
	return {
		event: {
			type: 'payment.refund_after_payout',
			actorId: null,
			recipients: [],
			entityType: 'paper',
			entityId: 'paper-1',
			idempotencyKey: 'idem-1',
			channels: ['activity', 'notification', 'email'],
			metadata: {
				paperId: 'paper-1',
				paperTitle: 'Paper One',
				amount: 40000,
				currency: 'brl',
				paidOutCents: 16000,
				paidPayoutCount: 2,
				fullyRefunded: true,
				recipientRoles: { 'admin-1': 'admin' },
				...metadata
			}
		},
		recipient: {
			userId: 'admin-1',
			channels: ['activity', 'notification', 'email'],
			idempotencyKey: 'idem-1',
			eventKey: 'event-1'
		}
	};
}

describe('payment.refund_after_payout templates', () => {
	it('tells the admins what was refunded and what reviewers already received', async () => {
		const notification = await getEventNotificationTemplate('payment.refund_after_payout')?.(
			context({})
		);

		expect(notification).toMatchObject({ title: 'Refund After Reviewer Payout', priority: 'high' });
		expect(notification?.content).toContain('fully refunded (BRL 400.00)');
		expect(notification?.content).toContain('2 reviewers had already been paid (BRL 160.00)');
		expect(notification?.content).toContain('does not allow refunds once a reviewer has been paid');
	});

	it('describes a partial refund to a single reviewer', async () => {
		const notification = await getEventNotificationTemplate('payment.refund_after_payout')?.(
			context({ fullyRefunded: false, amount: 10000, paidOutCents: 8000, paidPayoutCount: 1 })
		);

		expect(notification?.content).toContain('partially refunded (BRL 100.00)');
		expect(notification?.content).toContain('1 reviewer had already been paid');
	});

	it('has an email version', async () => {
		const email = await getEventEmailTemplate('payment.refund_after_payout')?.(context({}));

		expect(email?.subject).toContain('Refund After Reviewer Payout');
		expect(email?.text).toContain('fully refunded');
	});
});
