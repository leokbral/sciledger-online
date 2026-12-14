import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { SITE_URL } from '$env/static/private';
import { start_mongo } from '$lib/db/mongooseConnection';
import OrcidSignupClaim from '$lib/db/models/OrcidSignupClaim';
import { normalizeAndValidateEmail } from '$lib/server/auth/normalizeEmail';
import { isOrcidPlaceholderEmail } from '$lib/helpers/orcidPlaceholderEmail';
import {
	ORCID_SIGNUP_COOKIE_NAME,
	getOrcidSignupConfirmationUrl,
	isOrcidSignupExpired,
	prepareOrcidSignupEmail,
	sendOrcidSignupConfirmation
} from '$lib/server/auth/orcidSignupClaim';

/**
 * Accepts the address for a half-finished ORCID sign-up and sends the
 * confirmation link to it.
 *
 * This endpoint deliberately does NOT say whether the address already belongs
 * to an account. Doing so would turn the form into a membership oracle for any
 * address an attacker cares to try. The response is the same either way, and
 * what differs is only what the confirmation does once the link is used:
 * create an account, or link the ORCID iD to the one that is already there.
 */
export const POST: RequestHandler = async ({ request, cookies, url }) => {
	const claimId = cookies.get(ORCID_SIGNUP_COOKIE_NAME);
	if (!claimId) {
		return json(
			{ success: false, message: 'Your ORCID sign-in expired. Please sign in with ORCID again.' },
			{ status: 440 }
		);
	}

	let body: { email?: unknown; confirmEmail?: unknown; action?: unknown };
	try {
		body = await request.json();
	} catch {
		return json({ success: false, message: 'Invalid request.' }, { status: 400 });
	}

	const claim = await (async () => {
		await start_mongo();
		return OrcidSignupClaim.findOne({ id: claimId });
	})();
	if (!claim || isOrcidSignupExpired(claim.expiresAt)) {
		return json(
			{ success: false, message: 'Your ORCID sign-in expired. Please sign in with ORCID again.' },
			{ status: 440 }
		);
	}
	const resend = body.action === 'resend';
	const normalizedEmail = normalizeAndValidateEmail(resend ? claim.pendingEmail : body.email);
	if (!normalizedEmail) {
		return json(
			{ success: false, message: 'Please enter a valid email address.' },
			{ status: 400 }
		);
	}

	// The placeholder domain is not a real mailbox; accepting it here would
	// recreate exactly the dead end this flow exists to remove.
	if (isOrcidPlaceholderEmail(normalizedEmail)) {
		return json({ success: false, message: 'Please enter a real email address.' }, { status: 400 });
	}
	if (!resend && normalizedEmail !== normalizeAndValidateEmail(body.confirmEmail)) {
		return json({ success: false, message: 'Email addresses do not match.' }, { status: 400 });
	}
	if (claim.lastSentAt && Date.now() - new Date(claim.lastSentAt).getTime() < 60_000) {
		return json(
			{ success: false, message: 'Please wait before requesting another link.' },
			{ status: 429 }
		);
	}

	const prepared = prepareOrcidSignupEmail(normalizedEmail);
	const saved = await OrcidSignupClaim.findOneAndUpdate(
		{
			id: claimId,
			expiresAt: { $gt: new Date() },
			$or: [{ lastSentAt: null }, { lastSentAt: { $lte: new Date(Date.now() - 60_000) } }]
		},
		{
			$set: {
				pendingEmail: prepared.pendingEmail,
				tokenHash: prepared.tokenHash,
				lastSentAt: new Date(),
				expiresAt: prepared.expiresAt,
				updatedAt: new Date()
			}
		},
		{ new: true }
	);
	if (!saved)
		return json(
			{ success: false, message: 'Please wait before requesting another link.' },
			{ status: 429 }
		);

	try {
		await sendOrcidSignupConfirmation({
			to: prepared.pendingEmail,
			firstName: saved.firstName || 'there',
			confirmationUrl: getOrcidSignupConfirmationUrl(SITE_URL || url.origin, prepared.token)
		});
	} catch (error) {
		await OrcidSignupClaim.updateOne(
			{ id: claimId, tokenHash: prepared.tokenHash },
			{ $unset: { tokenHash: '', lastSentAt: '' } }
		);
		// Full detail stays in the server log; the client is told only that the
		// send failed, with no internals and nothing account-specific.
		console.error('❌ Failed to send ORCID sign-up confirmation:', error);
		return json(
			{ success: false, message: 'We could not send the confirmation email. Please try again.' },
			{ status: 502 }
		);
	}

	return json({
		success: true,
		email: `${prepared.pendingEmail.slice(0, 1)}***@${prepared.pendingEmail.split('@')[1]}`
	});
};
