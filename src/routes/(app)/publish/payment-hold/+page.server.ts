import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { env } from '$env/dynamic/private';
import { getStandaloneSubmissionPaymentConfig } from '$lib/server/payments/paymentConfig';
import { loadPaperPaymentState } from '$lib/server/payments/paperPaymentService';
import { getStripeKeyMode, getStripePublishableKey } from '$lib/server/payments/stripeClient';

export const load: PageServerLoad = async ({ locals, url }) => {
	if (!locals.user) {
		throw redirect(302, '/login');
	}

	const stripePublicKey = getStripePublishableKey();
	const stripeSecretKey = env.STRIPE_SECRET_KEY;
	const publicMode = getStripeKeyMode(stripePublicKey);
	const secretMode = getStripeKeyMode(stripeSecretKey);

	if (!stripePublicKey) {
		console.error('Stripe publishable key is not configured (STRIPE_PUBLISHABLE_KEY).');
		return {
			user: locals.user,
			stripePublicKey: null,
			error: 'Payment system is not configured. Please contact support.',
			...getStandaloneSubmissionPaymentConfig()
		};
	}
	if (!stripeSecretKey) {
		return {
			user: locals.user,
			stripePublicKey: null,
			error: 'Payment system is not configured. Stripe secret key is missing.',
			...getStandaloneSubmissionPaymentConfig()
		};
	}
	if (publicMode !== 'test' && publicMode !== 'live') {
		return {
			user: locals.user,
			stripePublicKey: null,
			error: 'Payment system is misconfigured. Stripe publishable key is invalid.',
			...getStandaloneSubmissionPaymentConfig()
		};
	}
	if (secretMode && secretMode !== 'unknown' && publicMode !== secretMode) {
		return {
			user: locals.user,
			stripePublicKey: null,
			error: 'Payment system is misconfigured. Stripe public and secret keys use different modes.',
			...getStandaloneSubmissionPaymentConfig()
		};
	}

	const paperId = url.searchParams.get('paperId');
	let paymentState = null;
	let paymentContext = getStandaloneSubmissionPaymentConfig();
	if (paperId) {
		try {
			const state = await loadPaperPaymentState(paperId, locals.user);
			paymentState = {
				state: state.state,
				status: (state.attempt as any)?.status ?? null,
				providerStatus: (state.attempt as any)?.providerStatus ?? null,
				paymentIntentId: (state.attempt as any)?.providerPaymentIntentId ?? null,
				receiptUrl: (state.attempt as any)?.receiptUrl ?? null,
				policy: state.policy,
				purpose: state.purpose,
				policyVersion: state.policyVersion
			};
			paymentContext = {
				amountCents: state.amountCents,
				currency: state.currency
			};
		} catch (error) {
			console.error('Failed to load paper payment state:', error);
		}
	}

	return {
		user: locals.user,
		stripePublicKey,
		...paymentContext,
		paymentState,
		paymentPolicyAccepted: Boolean(paymentState?.state === 'captured')
	};
};
