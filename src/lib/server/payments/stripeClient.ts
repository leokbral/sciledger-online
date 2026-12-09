import Stripe from 'stripe';
import { env } from '$env/dynamic/private';

export type StripeKeyMode = 'test' | 'live' | 'unknown';

let cachedClient: { key: string; client: Stripe } | null = null;

/**
 * Single source of truth for the server-side Stripe client.
 * Returns null when STRIPE_SECRET_KEY is not configured so callers can
 * answer with a clear "not configured" error instead of crashing.
 */
export function getStripeClient(): Stripe | null {
	const stripeSecretKey = env.STRIPE_SECRET_KEY;
	if (!stripeSecretKey) {
		return null;
	}

	if (cachedClient?.key !== stripeSecretKey) {
		cachedClient = { key: stripeSecretKey, client: new Stripe(stripeSecretKey) };
	}

	return cachedClient.client;
}

export function getStripeKeyMode(key: string | undefined | null): StripeKeyMode | null {
	if (!key) return null;
	if (/^(pk|sk|rk)_test_/.test(key)) return 'test';
	if (/^(pk|sk|rk)_live_/.test(key)) return 'live';
	return 'unknown';
}

const LEGACY_PUBLISHABLE_KEY_NAMES = [
	'STRIPE_PUBLIC_KEY',
	'VITE_STRIPE_PUBLISHABLE_KEY',
	'VITE_STRIPE_PUBLIC_KEY'
] as const;

let warnedAboutLegacyPublishableKey = false;

/**
 * STRIPE_PUBLISHABLE_KEY is the canonical name. Older deployments used other
 * names; they are still read so existing environments keep working, with a
 * one-time warning asking to rename them.
 */
export function getStripePublishableKey(): string | null {
	if (env.STRIPE_PUBLISHABLE_KEY) {
		return env.STRIPE_PUBLISHABLE_KEY;
	}

	for (const name of LEGACY_PUBLISHABLE_KEY_NAMES) {
		const value = env[name];
		if (value) {
			if (!warnedAboutLegacyPublishableKey) {
				warnedAboutLegacyPublishableKey = true;
				console.warn(`${name} is deprecated; rename it to STRIPE_PUBLISHABLE_KEY.`);
			}
			return value;
		}
	}

	return null;
}
