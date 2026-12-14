import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals, url }) => ({
	signedIn: Boolean(locals.user),
	next: url.searchParams.get('next') === 'complete-profile' ? '/complete-profile' : '/'
});
