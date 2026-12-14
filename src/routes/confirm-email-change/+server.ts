import { json, type RequestHandler } from '@sveltejs/kit';
import { start_mongo } from '$lib/db/mongooseConnection';
import Users from '$lib/db/models/User';
import {
	hashEmailChangeToken,
	isEmailChangeExpired,
	sendEmailChangedNotification
} from '$lib/server/auth/emailChange';
import { revokeAllUserSessions } from '$lib/server/auth/SessionService';
import { hasVerifiedContact } from '$lib/server/auth/verifiedContact';

const INVALID_OR_EXPIRED_MESSAGE = 'This confirmation link is invalid or has expired.';

function invalidLink(request: Request) {
	return request.headers.get('accept')?.includes('text/html')
		? new Response(null, { status: 303, headers: { Location: '/verify-email/invalid' } })
		: json({ error: INVALID_OR_EXPIRED_MESSAGE }, { status: 400 });
}

export const GET: RequestHandler = async ({ url, request }) => {
	try {
		await start_mongo();

		const token = url.searchParams.get('token');
		if (!token) {
			return invalidLink(request);
		}

		const tokenHash = hashEmailChangeToken(token);
		const user = await Users.findOne({ pendingEmailTokenHash: tokenHash });

		// A missing match covers both "never existed" and "already used" (the
		// hash is cleared on success below) -- neither is distinguished in the
		// response, so a reused or fabricated token reveals nothing.
		if (!user || !user.pendingEmail) {
			return invalidLink(request);
		}

		if (!user.pendingEmailExpiresAt || isEmailChangeExpired(user.pendingEmailExpiresAt)) {
			return invalidLink(request);
		}

		// Re-validate uniqueness: another account may have claimed this email
		// during the confirmation window since it was first requested.
		const collision = await Users.findOne({
			email: user.pendingEmail,
			id: { $ne: user.id }
		});
		if (collision) {
			return json({ error: 'This email is no longer available.' }, { status: 409 });
		}

		const oldEmail = user.email;
		const newEmail = user.pendingEmail;
		const oldContactVerified = hasVerifiedContact(user);

		const now = new Date();
		const changed = await Users.updateOne(
			{
				id: user.id,
				pendingEmail: newEmail,
				pendingEmailTokenHash: tokenHash,
				pendingEmailExpiresAt: { $gt: now }
			},
			{
				$set: {
					email: newEmail,
					emailVerified: true,
					emailVerifiedAt: now,
					verificationSource: 'email_change_confirmed',
					updatedAt: now.toISOString()
				},
				$unset: {
					pendingEmail: '',
					pendingEmailTokenHash: '',
					pendingEmailExpiresAt: '',
					pendingEmailLastSentAt: '',
					emailVerificationTokenHash: '',
					emailVerificationExpiresAt: ''
				}
			}
		);
		if (!changed.matchedCount) {
			return invalidLink(request);
		}

		// TODO(audit): emit an ACCOUNT_EMAIL_CHANGED audit event here once the
		// EventService idempotency-key strategy for account-security events is
		// decided -- see the note in src/routes/api/account/email-change/+server.ts
		// for why this isn't wired in yet. Payload: { userId: user.id,
		// previousEmail: oldEmail, newEmail, timestamp: new Date() }.

		// Revoke sessions when changing an already verified contact. An unverified
		// account keeps its session so it can leave the mandatory verification screen.
		if (oldContactVerified) {
			await revokeAllUserSessions(String(user.id || user._id), 'email_change');
		}

		try {
			if (oldContactVerified) {
				await sendEmailChangedNotification({
					to: oldEmail,
					firstName: user.firstName,
					newEmail
				});
			}
		} catch (error) {
			// The email change itself already succeeded; a failure to notify the
			// old address must not be reported back as a failed confirmation.
			console.error('Failed to send email-change audit notification:', error);
		}

		return request.headers.get('accept')?.includes('text/html')
			? new Response(null, { status: 303, headers: { Location: '/verify-email/success' } })
			: json({ success: true, email: newEmail });
	} catch (error) {
		if ((error as { code?: number })?.code === 11000) {
			return json({ error: 'This email is no longer available.' }, { status: 409 });
		}
		console.error('Error confirming email change:', error);
		return json({ error: 'Internal server error.' }, { status: 500 });
	}
};
