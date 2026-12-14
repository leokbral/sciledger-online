import { redirect } from '@sveltejs/kit';
import { dev } from '$app/environment';
import type { PageServerLoad } from './$types';
import { hasVerifiedContact } from '$lib/server/auth/verifiedContact';

export const load: PageServerLoad = async ({ locals, url }) => {
	if (dev && url.searchParams.has('preview')) {
		const state = url.searchParams.get('preview');
		return {
			firstName: 'Ada',
			preview: true,
			previewState: state === 'sent' || state === 'expired' ? state : 'empty'
		};
	}
	if (!locals.user) throw redirect(303, '/login');
	if (hasVerifiedContact(locals.user)) throw redirect(303, '/');
	return { firstName: locals.user.firstName || '', preview: false, previewState: 'empty' };
};
