import type Stripe from 'stripe';
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { env } from '$env/dynamic/private';
import { getStripeClient, getStripeKeyMode } from '$lib/server/payments/stripeClient';

/**
 * Developer tool for checking Stripe test keys with a hosted Checkout page.
 * It is not part of the paper payment flow (see paperPaymentService), is
 * disabled in production unless ENABLE_STRIPE_TEST_CHECKOUT=true, and never
 * runs with a live key.
 */
function getStripe() {
  if (getStripeKeyMode(env.STRIPE_SECRET_KEY) === 'live') {
    return 'live_key_not_allowed' as const;
  }
  return getStripeClient();
}

function isTestCheckoutEnabled() {
  return process.env.NODE_ENV !== 'production' || env.ENABLE_STRIPE_TEST_CHECKOUT === 'true';
}

export const POST: RequestHandler = async ({ request, url }) => {
  if (!isTestCheckoutEnabled()) {
    return json({ error: 'Stripe checkout test route is disabled' }, { status: 404 });
  }

  const stripe = getStripe();
  if (stripe === 'live_key_not_allowed') {
    return json({ error: 'Stripe checkout test route cannot use a live secret key' }, { status: 403 });
  }
  if (!stripe) {
    return json({ error: 'Stripe not configured' }, { status: 500 });
  }

  const body = await request.json();
  const priceId = body?.priceId as string | undefined;
  const quantity = typeof body?.quantity === 'number' ? body.quantity : 1;
  const amount = typeof body?.amount === 'number' ? body.amount : undefined;
  const currency = (body?.currency as string | undefined)?.toLowerCase();
  const productName = (body?.productName as string | undefined) ?? 'SciLedger Payment';

  // Prefer using a Stripe Price ID, but allow an ad-hoc price via price_data for quick testing.
  if (!priceId && (amount === undefined || !currency)) {
    return json({
      error:
        'Must provide `priceId` or (`amount` + `currency`). Example: { "amount": 1000, "currency": "brl" }'
    }, { status: 400 });
  }

  const lineItem: Stripe.Checkout.SessionCreateParams.LineItem = priceId
    ? { price: priceId, quantity }
    : {
        price_data: {
          currency: currency as string,
          product_data: { name: productName },
          unit_amount: amount as number
        },
        quantity
      };

  const siteBase = env.SITE_URL || url.origin;
  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    payment_method_types: ['card'],
    line_items: [lineItem],
    // There are no dedicated result pages for this developer tool; Stripe
    // returns to the site root with the outcome in the query string.
    success_url: `${siteBase}/?stripe_test_checkout=success&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${siteBase}/?stripe_test_checkout=cancelled`
  });

  return json({ url: session.url });
};
