import { isOrcidPlaceholderEmail } from '$lib/helpers/orcidPlaceholderEmail';

/**
 * Shared rules for attaching an ORCID iD to an account that already exists,
 * because someone proved control of that account's address by opening a link
 * sent to it. Used by /orcid/confirm (sign-up that has not created an account
 * yet) and /confirm-email-change (an ORCID-only account created earlier).
 *
 * Nothing is merged: the existing account keeps its papers, reviews and
 * settings and simply gains ORCID as a second way to sign in.
 */

export const ORCID_LINK_VERIFICATION_SOURCE = 'orcid_email_confirmed';

type OrcidLinkTarget = {
	orcid?: string | null;
	emailVerifiedAt?: Date | string | null;
};

/** An account created by ORCID sign-in that never got a real address. */
export function isOrcidOnlyAccount(user: {
	orcid?: string | null;
	email?: string | null;
}): boolean {
	return Boolean(user.orcid) && isOrcidPlaceholderEmail(user.email);
}

/** The target may receive this iD unless it already holds a different one. */
export function canLinkOrcidTo(target: OrcidLinkTarget, orcid: string): boolean {
	return !target.orcid || target.orcid === orcid;
}

/**
 * Fields written on the account that receives the iD. Opening the link proved
 * the address is still theirs, so it counts as verified from now on; an
 * earlier verification date is kept.
 */
export function buildOrcidLinkFields(target: OrcidLinkTarget, orcid: string, now = new Date()) {
	return {
		orcid,
		emailVerified: true,
		emailVerifiedAt: target.emailVerifiedAt || now,
		verificationSource: ORCID_LINK_VERIFICATION_SOURCE,
		updatedAt: now.toISOString()
	};
}
