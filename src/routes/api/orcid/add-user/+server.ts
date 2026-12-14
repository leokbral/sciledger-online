import { json, type RequestHandler } from '@sveltejs/kit';

// ORCID accounts are created only after the email confirmation link is opened.
// This retired endpoint remains explicit so legacy clients cannot bypass that flow.
export const POST: RequestHandler = async ({ locals }) => {
	if (!locals.user) return json({ error: 'Authentication required.' }, { status: 401 });
	return json({ error: 'Complete ORCID sign-in and email confirmation instead.' }, { status: 410 });
};
