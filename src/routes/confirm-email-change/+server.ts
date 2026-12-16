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
import { respondWithSession } from '$lib/server/auth/authResponse';
import {
	buildOrcidLinkFields,
	canLinkOrcidTo,
	isOrcidOnlyAccount
} from '$lib/server/orcid/orcidLink';

const INVALID_OR_EXPIRED_MESSAGE = 'This confirmation link is invalid or has expired.';
const ORCID_CONFLICT_MESSAGE =
	'This account already has a different ORCID iD connected. Nothing was changed.';

function wantsHtml(request: Request) {
	return Boolean(request.headers.get('accept')?.includes('text/html'));
}

function invalidLink(request: Request) {
	return wantsHtml(request)
		? new Response(null, { status: 303, headers: { Location: '/verify-email/invalid' } })
		: json({ error: INVALID_OR_EXPIRED_MESSAGE }, { status: 400 });
}

function orcidConflict(request: Request) {
	return wantsHtml(request)
		? new Response(null, {
				status: 303,
				headers: { Location: '/verify-email/invalid?reason=orcid-in-use' }
			})
		: json({ error: ORCID_CONFLICT_MESSAGE }, { status: 409 });
}

type LinkAccount = {
	id?: unknown;
	_id?: unknown;
	orcid?: string | null;
	pendingEmail?: string | null;
	emailVerifiedAt?: Date | string | null;
};

/**
 * Matches exactly one account. Mongoose drops `undefined` from a filter, so
 * `{ id: doc.id }` on a legacy document without `id` would match any account.
 */
function accountFilter(doc: { id?: unknown; _id?: unknown }) {
	if (doc.id) return { id: doc.id };
	if (doc._id) return { _id: doc._id };
	throw new Error('Account has no identifier.');
}

const PENDING_CHANGE_FIELDS = {
	pendingEmail: '',
	pendingEmailTokenHash: '',
	pendingEmailExpiresAt: '',
	pendingEmailLastSentAt: '',
	emailVerificationTokenHash: '',
	emailVerificationExpiresAt: ''
};

/**
 * The ORCID-only account asked for an address that already belongs to another
 * account, and the owner of that address opened the link. Move the ORCID iD to
 * that account and sign the browser in there.
 *
 * Nothing else moves: papers, reviews and anything else on the ORCID-only
 * account stay where they are. That account keeps a pointer to where its iD
 * went (orcidLinkedToUserId) so an admin can reconcile it later.
 */
async function linkOrcidToExistingAccount(
	source: LinkAccount,
	target: LinkAccount,
	tokenHash: string,
	request: Request,
	url: URL
): Promise<Response> {
	const orcid = String(source.orcid);
	if (!canLinkOrcidTo(target, orcid)) {
		return orcidConflict(request);
	}

	const targetId = String(target.id || target._id);
	const now = new Date();

	// Consume the token and release the iD in one guarded write. The orcid index
	// is unique, so the iD has to leave this account before the target can hold it.
	const released = await Users.updateOne(
		{
			...accountFilter(source),
			orcid,
			pendingEmail: source.pendingEmail,
			pendingEmailTokenHash: tokenHash,
			pendingEmailExpiresAt: { $gt: now }
		},
		{
			$set: { orcidLinkedToUserId: targetId, orcidLinkedAt: now, updatedAt: now.toISOString() },
			$unset: {
				...PENDING_CHANGE_FIELDS,
				orcid: '',
				orcidAccessToken: '',
				orcidRefreshToken: '',
				orcidTokenExpiry: ''
			}
		}
	);
	if (!released.matchedCount) {
		return invalidLink(request);
	}

	let linked = false;
	try {
		// Guarded so an iD connected to the target in the meantime is never replaced.
		const result = await Users.updateOne(
			{ ...accountFilter(target), orcid: { $in: [null, orcid] } },
			{ $set: buildOrcidLinkFields(target, orcid, now) }
		);
		linked = result.matchedCount > 0;
	} catch (error) {
		console.error('Failed to attach the ORCID iD to the existing account:', error);
	}

	if (!linked) {
		// Give the iD back so the person can still sign in with ORCID.
		await Users.updateOne(
			{ ...accountFilter(source), orcidLinkedToUserId: targetId },
			{ $set: { orcid }, $unset: { orcidLinkedToUserId: '', orcidLinkedAt: '' } }
		);
		return orcidConflict(request);
	}

	// The ORCID-only account can no longer be signed in to; end its sessions.
	await revokeAllUserSessions(String(source.id || source._id), 'orcid_linked_to_existing_account');

	const session = await respondWithSession(
		{ user: target },
		{ request, url, method: 'email_link' }
	);
	const response = wantsHtml(request)
		? new Response(null, {
				status: 303,
				headers: { Location: '/verify-email/success?linked=orcid' }
			})
		: json({ success: true, linked: true });
	for (const cookie of session.headers.getSetCookie()) {
		response.headers.append('set-cookie', cookie);
	}
	return response;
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
			if (isOrcidOnlyAccount(user)) {
				return await linkOrcidToExistingAccount(user, collision, tokenHash, request, url);
			}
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
				$unset: PENDING_CHANGE_FIELDS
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

		return wantsHtml(request)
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
