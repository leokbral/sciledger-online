import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import Users from '$lib/db/models/User';
import { start_mongo } from '$lib/db/mongooseConnection';
import {
	createConnectOnboardingLink,
	createRecipientConnectedAccount,
	getConnectedAccountStatus,
	reviewerPaymentsStatusFields
} from '$lib/services/stripeConnect';
import { getStripeClient } from '$lib/server/payments/stripeClient';
import { env } from '$env/dynamic/private';
import { hasReviewerCapability } from '$lib/server/authorization/reviewerCapability';

const CONNECT_UNAVAILABLE_MESSAGE =
	'Reviewer payouts are temporarily unavailable. Please try again later.';

function isConnectNotEnabledError(error: unknown): boolean {
	if (!(error instanceof Error)) {
		return false;
	}

	const message = error.message.toLowerCase();
	return (
		message.includes('signed up for connect') ||
		message.includes("create new accounts if you've signed up for connect") ||
		message.includes('you can only create new accounts')
	);
}

/**
 * Stores the new account id on the reviewer right away, so a failure later
 * (onboarding link, status) never makes the next attempt create another
 * Stripe account. Only fills an empty slot: if a concurrent request stored an
 * account first, that one is kept and returned.
 */
async function storeNewAccountId(userId: string, accountId: string): Promise<string> {
	const saved: any = await Users.findOneAndUpdate(
		{
			id: userId,
			$or: [
				{ 'reviewerPayments.stripeConnectAccountId': { $exists: false } },
				{ 'reviewerPayments.stripeConnectAccountId': { $in: ['', null] } }
			]
		},
		{
			$set: {
				'reviewerPayments.stripeConnectAccountId': accountId,
				'reviewerPayments.onboardingStartedAt': new Date()
			}
		},
		{ new: true }
	).lean();
	if (saved) return accountId;

	const current: any = await Users.findOne({ id: userId }).select('reviewerPayments').lean();
	return String(current?.reviewerPayments?.stripeConnectAccountId || accountId);
}

export const POST: RequestHandler = async ({ locals, url }) => {
	try {
		await start_mongo();

		const user = locals.user;
		if (!user) {
			return json({ error: 'User not authenticated' }, { status: 401 });
		}

		if (!(await hasReviewerCapability(user))) {
			return json({ error: 'Only reviewers can connect Stripe accounts' }, { status: 403 });
		}

		const stripe = getStripeClient();
		if (!stripe) {
			return json({ error: 'Stripe is not configured on the server' }, { status: 500 });
		}

		const userDoc: any = await Users.findOne({ id: user.id })
			.select('id email firstName lastName reviewerPayments')
			.lean();
		if (!userDoc) {
			return json({ error: 'User not found' }, { status: 404 });
		}

		let accountId = userDoc.reviewerPayments?.stripeConnectAccountId as string | undefined;
		if (!accountId) {
			const displayName = `${userDoc.firstName ?? ''} ${userDoc.lastName ?? ''}`.trim();
			const connectedAccount = await createRecipientConnectedAccount(stripe, {
				email: userDoc.email,
				displayName: displayName || undefined,
				reviewerId: user.id
			});
			accountId = await storeNewAccountId(user.id, connectedAccount.id);
		}

		const accountStatus = await getConnectedAccountStatus(stripe, accountId);

		const siteBase = env.SITE_URL || `${url.protocol}//${url.host}`;
		const onboardingUrl = await createConnectOnboardingLink(stripe, accountId, {
			returnUrl: `${siteBase}/settings/payments?connect=return`,
			refreshUrl: `${siteBase}/settings/payments?connect=refresh`,
			apiVersion: accountStatus.apiVersion
		});

		const statusFields = reviewerPaymentsStatusFields(accountStatus, userDoc.reviewerPayments);
		await Users.updateOne(
			{ id: user.id },
			{
				$set: {
					...Object.fromEntries(
						Object.entries(statusFields).map(([key, value]) => [`reviewerPayments.${key}`, value])
					),
					...(userDoc.reviewerPayments?.onboardingStartedAt
						? {}
						: { 'reviewerPayments.onboardingStartedAt': new Date() })
				}
			}
		);

		return json({
			success: true,
			onboardingUrl,
			accountId,
			accountStatus
		});
	} catch (error: unknown) {
		console.error('Error creating Stripe Connect onboarding link:', error);

		if (isConnectNotEnabledError(error)) {
			return json(
				{ error: CONNECT_UNAVAILABLE_MESSAGE, code: 'connect_unavailable' },
				{ status: 400 }
			);
		}

		const message = error instanceof Error ? error.message : 'Unknown error';
		return json({ error: `Failed to create onboarding link: ${message}` }, { status: 500 });
	}
};
