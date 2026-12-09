import type Stripe from 'stripe';
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { env } from '$env/dynamic/private';
import {
	paymentIntentIdFromCharge,
	recordStripePaymentIntentEvent
} from '$lib/server/payments/paperPaymentService';
import { syncConnectedAccountFromStripe } from '$lib/server/payments/reviewerPayoutService';
import { getStripeClient } from '$lib/server/payments/stripeClient';

const PAYMENT_INTENT_EVENTS = new Set([
	'payment_intent.succeeded',
	'payment_intent.payment_failed',
	'payment_intent.canceled',
	'payment_intent.processing',
	'payment_intent.requires_action'
]);

const CHARGE_REFUND_EVENTS = new Set(['charge.refunded', 'charge.refund.updated']);

/**
 * Platform events are signed with STRIPE_WEBHOOK_SECRET. Connect events
 * (account.updated for reviewer accounts) come from a separate Connect
 * endpoint in the Stripe dashboard, signed with STRIPE_CONNECT_WEBHOOK_SECRET;
 * both endpoints can point at this URL.
 */
function webhookSecrets() {
	return [env.STRIPE_WEBHOOK_SECRET, env.STRIPE_CONNECT_WEBHOOK_SECRET].filter(
		(secret): secret is string => Boolean(secret)
	);
}

function constructEvent(stripe: Stripe, body: string, signature: string, secrets: string[]) {
	let lastError: unknown;
	for (const secret of secrets) {
		try {
			return stripe.webhooks.constructEvent(body, signature, secret);
		} catch (error) {
			lastError = error;
		}
	}
	throw lastError;
}

export const POST: RequestHandler = async ({ request }) => {
	const stripe = getStripeClient();
	if (!stripe) {
		console.error('STRIPE_SECRET_KEY not configured');
		return json({ error: 'Stripe is not configured on the server' }, { status: 500 });
	}

	const secrets = webhookSecrets();
	if (secrets.length === 0) {
		console.error('STRIPE_WEBHOOK_SECRET not configured');
		return json({ error: 'Webhook secret not configured' }, { status: 500 });
	}

	const signature = request.headers.get('stripe-signature') || '';
	const body = await request.text();

	let event: Stripe.Event;
	try {
		event = constructEvent(stripe, body, signature, secrets);
	} catch (error) {
		console.error('Webhook signature verification failed:', error);
		return json({ error: 'Invalid signature' }, { status: 400 });
	}

	try {
		if (PAYMENT_INTENT_EVENTS.has(event.type)) {
			const paymentIntent = event.data.object as Stripe.PaymentIntent;
			await recordStripePaymentIntentEvent({
				paymentIntentId: paymentIntent.id,
				stripeEventId: event.id,
				eventType: event.type
			});
		} else if (CHARGE_REFUND_EVENTS.has(event.type)) {
			const object = event.data.object as Stripe.Charge | Stripe.Refund;
			const paymentIntentId =
				object.object === 'charge'
					? paymentIntentIdFromCharge(object)
					: typeof object.payment_intent === 'string'
						? object.payment_intent
						: (object.payment_intent?.id ?? null);
			await recordStripePaymentIntentEvent({
				paymentIntentId,
				stripeEventId: event.id,
				eventType: event.type
			});
		} else if (event.type === 'account.updated') {
			await syncConnectedAccountFromStripe(event.data.object as Stripe.Account);
		}

		return json({ received: true });
	} catch (error) {
		// A 5xx makes Stripe retry the event later.
		console.error('Webhook processing error:', error);
		return json({ error: 'Internal server error' }, { status: 500 });
	}
};
