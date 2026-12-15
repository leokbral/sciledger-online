import { json, type RequestHandler } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import Users from '$lib/db/models/User';
import { start_mongo } from '$lib/db/mongooseConnection';
import { isOrcidPlaceholderEmail } from '$lib/helpers/orcidPlaceholderEmail';
import { normalizeAndValidateEmail, normalizeEmail } from '$lib/server/auth/normalizeEmail';
import { hasVerifiedContact } from '$lib/server/auth/verifiedContact';
import {
	generateEmailVerificationToken,
	getEmailVerificationCooldownSeconds,
	getEmailVerificationExpiresAt,
	getEmailVerificationUrl,
	hashEmailVerificationToken,
	sendEmailVerification
} from '$lib/server/auth/emailVerification';
import {
	getEmailChangeConfirmationUrl,
	getEmailChangeCooldownSeconds,
	prepareEmailChange,
	sendEmailChangeConfirmation,
	sendOrcidLinkConfirmation
} from '$lib/server/auth/emailChange';
import { isOrcidOnlyAccount } from '$lib/server/orcid/orcidLink';

function maskEmail(email?: string | null): string | null {
	if (!email) return null;
	const [local, domain] = email.split('@');
	if (!domain) return null;
	return `${local.slice(0, 1)}***@${domain}`;
}

async function getUser(id?: string) {
	if (!id) return null;
	await start_mongo();
	return Users.findOne({ $or: [{ id }, { _id: id }] }).select('+pendingEmailTokenHash');
}

function status(user: any) {
	const pending = Boolean(user.pendingEmail && user.pendingEmailTokenHash);
	const current = !isOrcidPlaceholderEmail(user.email) && !hasVerifiedContact(user);
	const expiresAt = pending
		? user.pendingEmailExpiresAt
		: current
			? user.emailVerificationExpiresAt
			: null;
	const lastSentAt = pending
		? user.pendingEmailLastSentAt
		: current
			? user.emailVerificationLastSentAt
			: null;
	return {
		verified: hasVerifiedContact(user),
		currentEmail: isOrcidPlaceholderEmail(user.email) ? null : maskEmail(user.email),
		sentTo: pending ? maskEmail(user.pendingEmail) : lastSentAt ? maskEmail(user.email) : null,
		expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
		expired: Boolean(expiresAt && new Date(expiresAt).getTime() <= Date.now()),
		retryAfterSeconds: lastSentAt
			? pending
				? getEmailChangeCooldownSeconds(lastSentAt)
				: getEmailVerificationCooldownSeconds(lastSentAt)
			: 0
	};
}

export const GET: RequestHandler = async ({ locals }) => {
	const user = await getUser(locals.user?.id);
	return user ? json(status(user)) : json({ error: 'Authentication required.' }, { status: 401 });
};

export const POST: RequestHandler = async ({ locals, request, url }) => {
	const siteUrl = env.SITE_URL || env.PUBLIC_SITE_URL || url.origin;
	const user = await getUser(locals.user?.id);
	if (!user) return json({ error: 'Authentication required.' }, { status: 401 });
	if (hasVerifiedContact(user)) return json(status(user));

	let body: { email?: unknown; confirmEmail?: unknown; action?: unknown };
	try {
		body = await request.json();
	} catch {
		return json({ error: 'Invalid request.' }, { status: 400 });
	}

	const resend = body.action === 'resend';
	const email = resend
		? normalizeAndValidateEmail(user.pendingEmail || user.email)
		: normalizeAndValidateEmail(body.email);
	if (!email || isOrcidPlaceholderEmail(email)) {
		return json({ error: 'Enter a real email address.' }, { status: 400 });
	}
	if (!resend && email !== normalizeAndValidateEmail(body.confirmEmail)) {
		return json({ error: 'Email addresses do not match.' }, { status: 400 });
	}
	const changing = email !== normalizeEmail(user.email);
	const latestSend = Math.max(
		user.pendingEmailLastSentAt ? new Date(user.pendingEmailLastSentAt).getTime() : 0,
		user.emailVerificationLastSentAt ? new Date(user.emailVerificationLastSentAt).getTime() : 0
	);
	if (latestSend && Date.now() - latestSend < 60_000) {
		return json(
			{ error: 'Please wait before requesting another link.', ...status(user) },
			{ status: 429 }
		);
	}
	const cutoff = new Date(Date.now() - 60_000);
	const rateLimitedUpdate = {
		id: user.id,
		email: user.email,
		$and: [
			{ $or: [{ pendingEmailLastSentAt: null }, { pendingEmailLastSentAt: { $lte: cutoff } }] },
			{
				$or: [
					{ emailVerificationLastSentAt: null },
					{ emailVerificationLastSentAt: { $lte: cutoff } }
				]
			}
		]
	};
	if (changing) {
		const collision = await Users.findOne({ email, id: { $ne: user.id } });
		// An ORCID-only account may claim an address that is already on another
		// account: opening the link connects the ORCID iD to that account (see
		// /confirm-email-change). The response stays identical to the free-address
		// case so this form never reveals whether an address is registered; only
		// the email, which just the mailbox owner reads, explains the link.
		const linkToExisting = Boolean(collision) && isOrcidOnlyAccount(user);
		if (collision && !linkToExisting) {
			return json({ error: 'This email is unavailable.' }, { status: 409 });
		}
		const prepared = prepareEmailChange(email);
		const updated = await Users.updateOne(rateLimitedUpdate, {
			$set: {
				pendingEmail: prepared.pendingEmail,
				pendingEmailTokenHash: prepared.pendingEmailTokenHash,
				pendingEmailExpiresAt: prepared.pendingEmailExpiresAt,
				pendingEmailLastSentAt: prepared.pendingEmailLastSentAt
			},
			$unset: { emailVerificationTokenHash: '', emailVerificationExpiresAt: '' }
		});
		if (!updated.matchedCount)
			return json({ error: 'Please wait before requesting another link.' }, { status: 429 });
		Object.assign(user, prepared, {
			emailVerificationTokenHash: undefined,
			emailVerificationExpiresAt: undefined
		});
		try {
			const confirmationUrl = getEmailChangeConfirmationUrl(siteUrl, prepared.token);
			if (linkToExisting) {
				await sendOrcidLinkConfirmation({
					to: email,
					requesterName: [user.firstName, user.lastName].filter(Boolean).join(' ') || 'Unknown',
					orcid: String(user.orcid),
					confirmationUrl
				});
			} else {
				await sendEmailChangeConfirmation({
					to: email,
					firstName: user.firstName,
					confirmationUrl
				});
			}
		} catch (error) {
			console.error('Failed to send contact confirmation:', error);
			await Users.updateOne(
				{ id: user.id, pendingEmailTokenHash: prepared.pendingEmailTokenHash },
				{
					$unset: {
						pendingEmailTokenHash: '',
						pendingEmailExpiresAt: '',
						pendingEmailLastSentAt: ''
					}
				}
			);
			return json({ error: 'Could not send the link. Please try again.' }, { status: 502 });
		}
	} else {
		const token = generateEmailVerificationToken();
		const hash = hashEmailVerificationToken(token);
		const expiresAt = getEmailVerificationExpiresAt();
		const sentAt = new Date();
		const updated = await Users.updateOne(rateLimitedUpdate, {
			$set: {
				emailVerificationTokenHash: hash,
				emailVerificationExpiresAt: expiresAt,
				emailVerificationLastSentAt: sentAt
			},
			$unset: {
				pendingEmail: '',
				pendingEmailTokenHash: '',
				pendingEmailExpiresAt: '',
				pendingEmailLastSentAt: ''
			}
		});
		if (!updated.matchedCount)
			return json({ error: 'Please wait before requesting another link.' }, { status: 429 });
		Object.assign(user, {
			pendingEmail: undefined,
			pendingEmailTokenHash: undefined,
			pendingEmailExpiresAt: undefined,
			pendingEmailLastSentAt: undefined,
			emailVerificationTokenHash: hash,
			emailVerificationExpiresAt: expiresAt,
			emailVerificationLastSentAt: sentAt
		});
		try {
			await sendEmailVerification({
				to: email,
				firstName: user.firstName,
				verificationUrl: getEmailVerificationUrl(siteUrl, token)
			});
		} catch (error) {
			console.error('Failed to send contact verification:', error);
			await Users.updateOne(
				{ id: user.id, emailVerificationTokenHash: hash },
				{
					$unset: {
						emailVerificationTokenHash: '',
						emailVerificationExpiresAt: '',
						emailVerificationLastSentAt: ''
					}
				}
			);
			return json({ error: 'Could not send the link. Please try again.' }, { status: 502 });
		}
	}
	return json({ success: true, ...status(user) });
};
