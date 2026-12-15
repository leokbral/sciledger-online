import { redirect } from '@sveltejs/kit';
import { dev } from '$app/environment';
import type { PageServerLoad } from './$types';
import { hasVerifiedContact } from '$lib/server/auth/verifiedContact';
import { isOrcidOnlyAccount } from '$lib/server/orcid/orcidLink';

export const load: PageServerLoad = async ({ locals, url }) => {
	if (dev && url.searchParams.has('preview')) {
		const state = url.searchParams.get('preview');
		return {
			firstName: 'Ada',
			// Previews show the ORCID-only notice so it can be reviewed locally.
			orcidOnly: true,
			preview: true,
			previewState: state === 'sent' || state === 'expired' ? state : 'empty'
		};
	}
	if (!locals.user) throw redirect(303, '/login');
	if (hasVerifiedContact(locals.user)) throw redirect(303, '/');
	return {
		firstName: locals.user.firstName || '',
		orcidOnly: isOrcidOnlyAccount(locals.user),
		preview: false,
		previewState: 'empty'
	};
};
