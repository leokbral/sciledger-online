import { json, type RequestHandler } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import { start_mongo } from '$lib/db/mongooseConnection';
import Users from '$lib/db/models/User';
import {
	EMAIL_VERIFICATION_RESEND_COOLDOWN_MS,
	generateEmailVerificationToken,
	getEmailVerificationExpiresAt,
	getEmailVerificationUrl,
	hashEmailVerificationToken,
	sendEmailVerification
} from '$lib/server/auth/emailVerification';
import { normalizeAndValidateEmail } from '$lib/server/auth/normalizeEmail';

const genericSuccess = {
	success: true,
	message: 'If an account exists for this email, a verification email has been sent.'
};

export const POST: RequestHandler = async ({ request, url }) => {
	let body: { email?: unknown };
	try {
		body = await request.json();
	} catch {
		return json({ error: 'Invalid request.' }, { status: 400 });
	}
	const email = normalizeAndValidateEmail(body?.email);
	if (!email) return json({ error: 'A valid email is required.' }, { status: 400 });

	try {
		await start_mongo();
		const now = new Date();
		const token = generateEmailVerificationToken();
		const hash = hashEmailVerificationToken(token);
		const user = await Users.findOneAndUpdate(
			{
				email,
				emailVerified: false,
				verificationSource: 'register',
				$or: [
					{ emailVerificationLastSentAt: null },
					{
						emailVerificationLastSentAt: {
							$lte: new Date(now.getTime() - EMAIL_VERIFICATION_RESEND_COOLDOWN_MS)
						}
					}
				]
			},
			{
				$set: {
					emailVerificationTokenHash: hash,
					emailVerificationExpiresAt: getEmailVerificationExpiresAt(now),
					emailVerificationLastSentAt: now,
					updatedAt: now.toISOString()
				}
			},
			// The previous token hash is needed to roll back if delivery fails.
			{ new: false, projection: '+emailVerificationTokenHash' }
		);
		if (!user) return json(genericSuccess);

		try {
			await sendEmailVerification({
				to: user.email,
				firstName: user.firstName,
				verificationUrl: getEmailVerificationUrl(env.SITE_URL || url.origin, token)
			});
		} catch (deliveryError) {
			const previous = {
				emailVerificationTokenHash: user.emailVerificationTokenHash,
				emailVerificationExpiresAt: user.emailVerificationExpiresAt,
				emailVerificationLastSentAt: user.emailVerificationLastSentAt
			};
			const set: Record<string, unknown> = {};
			const unset: Record<string, string> = {};
			for (const [key, value] of Object.entries(previous)) {
				if (value == null) unset[key] = '';
				else set[key] = value;
			}
			try {
				await Users.updateOne(
					{ email, emailVerified: false, emailVerificationTokenHash: hash },
					{
						...(Object.keys(set).length ? { $set: set } : {}),
						...(Object.keys(unset).length ? { $unset: unset } : {})
					}
				);
			} catch (rollbackError) {
				console.error('Failed to restore email verification state:', rollbackError);
			}
			console.error('Failed to send verification email:', deliveryError);
			return json(
				{
					error: 'We could not send the verification email. Please try again later.',
					code: 'email_delivery_failed'
				},
				{ status: 503 }
			);
		}

		return json(genericSuccess);
	} catch (error) {
		console.error('Email verification resend failed:', error);
		return json(
			{
				error: 'Unable to process verification right now. Please try again later.',
				code: 'verification_unavailable'
			},
			{ status: 500 }
		);
	}
};
