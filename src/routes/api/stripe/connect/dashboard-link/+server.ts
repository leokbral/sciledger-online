import { json } from '@sveltejs/kit';
import Stripe from 'stripe';
import type { RequestHandler } from './$types';
import Users from '$lib/db/models/User';
import { start_mongo } from '$lib/db/mongooseConnection';
import { createConnectDashboardLink } from '$lib/services/stripeConnect';
import { getStripeClient } from '$lib/server/payments/stripeClient';

export const POST: RequestHandler = async ({ locals }) => {
	try {
		await start_mongo();

		const user = locals.user;
		if (!user) {
			return json({ error: 'User not authenticated' }, { status: 401 });
		}

		const userDoc = await Users.findOne({ id: user.id }).lean();
		if (!userDoc) {
			return json({ error: 'User not found' }, { status: 404 });
		}

		const accountId = userDoc.reviewerPayments?.stripeConnectAccountId as string | undefined;
		if (!accountId) {
			return json({ error: 'No Stripe Connect account found for this reviewer' }, { status: 400 });
		}

		const stripe = getStripeClient();
		if (!stripe) {
			return json({ error: 'Stripe is not configured on the server' }, { status: 500 });
		}

		const dashboardUrl = await createConnectDashboardLink(stripe, accountId);
		return json({ success: true, dashboardUrl });
	} catch (error: unknown) {
		console.error('Error creating Stripe dashboard link:', error);
		if (
			error instanceof Stripe.errors.StripeInvalidRequestError &&
			error.message.toLowerCase().includes('has not completed onboarding')
		) {
			return json(
				{
					code: 'onboarding_required',
					error: 'Complete Stripe onboarding before opening your dashboard.'
				},
				{ status: 409 }
			);
		}
		if (error instanceof Stripe.errors.StripeConnectionError) {
			return json(
				{ error: 'Unable to reach Stripe right now. Please try opening the dashboard again.' },
				{ status: 503 }
			);
		}
		return json(
			{ error: 'Failed to create dashboard link. Please try again later.' },
			{ status: 500 }
		);
	}
};
