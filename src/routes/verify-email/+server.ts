import { error, redirect, type RequestHandler } from '@sveltejs/kit';
import { start_mongo } from '$lib/db/mongooseConnection';
import Users from '$lib/db/models/User';
import { hashEmailVerificationToken } from '$lib/server/auth/emailVerification';

export const GET: RequestHandler = async ({ url, request }) => {
	await start_mongo();

	const token = url.searchParams.get('token');
	if (!token) {
		if (request.headers.get('accept')?.includes('text/html')) {
			return new Response(null, { status: 303, headers: { Location: '/verify-email/invalid' } });
		}
		error(400, 'Verification token is required.');
	}

	const tokenHash = hashEmailVerificationToken(token);
	const now = new Date();
	const user = await Users.findOneAndUpdate(
		{ emailVerificationTokenHash: tokenHash, emailVerificationExpiresAt: { $gt: now } },
		{
			$set: {
				emailVerified: true,
				emailVerifiedAt: now,
				verificationSource: 'email_confirmed',
				updatedAt: now.toISOString()
			},
			$unset: { emailVerificationTokenHash: '', emailVerificationExpiresAt: '' }
		},
		{ new: true }
	);
	if (!user) {
		if (request.headers.get('accept')?.includes('text/html')) {
			return new Response(null, { status: 303, headers: { Location: '/verify-email/invalid' } });
		}
		error(400, 'This verification link is invalid or has expired.');
	}

	throw redirect(302, '/verify-email/success');
};
