import type { PageServerLoad } from './$types';
import { signupContinueDestination } from '$lib/server/auth/returnTo';

export const load: PageServerLoad = ({ locals, url }) => ({
	signedIn: Boolean(locals.user),
	// Set by /confirm-email-change when the ORCID iD was connected to an existing account.
	orcidLinked: url.searchParams.get('linked') === 'orcid',
	next: signupContinueDestination(url.searchParams)
});
