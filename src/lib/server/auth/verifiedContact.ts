import { isOrcidPlaceholderEmail } from '$lib/helpers/orcidPlaceholderEmail';

export function hasVerifiedContact(user: {
	email?: string | null;
	emailVerified?: boolean | null;
	verificationSource?: string | null;
}): boolean {
	// Legacy ORCID callbacks marked public addresses verified without a SciLedger link.
	return (
		user.emailVerified === true &&
		user.verificationSource !== 'orcid' &&
		Boolean(user.email) &&
		!isOrcidPlaceholderEmail(user.email)
	);
}
