import * as cookie from 'cookie';
import { hubLoginReturnTo, safeReturnTo } from '$lib/helpers/authReturnTo';

export const AUTH_RETURN_TO_COOKIE = 'auth_return_to';

export function getAuthReturnTo(request: Request): string {
	const cookies = cookie.parse(request.headers.get('cookie') || '');
	return hubLoginReturnTo(
		new URLSearchParams({
			from: 'hub-submission',
			returnTo: cookies[AUTH_RETURN_TO_COOKIE] || ''
		})
	);
}

export function clearAuthReturnTo(response: Response, secure: boolean): void {
	response.headers.append(
		'set-cookie',
		cookie.serialize(AUTH_RETURN_TO_COOKIE, '', {
			path: '/',
			httpOnly: true,
			sameSite: 'lax',
			secure,
			maxAge: 0
		})
	);
}

export function profileReturnTo(returnTo: string): string {
	const destination = safeReturnTo(returnTo);
	return destination === '/'
		? '/complete-profile'
		: `/complete-profile?${new URLSearchParams({ returnTo: destination })}`;
}

const SIGNUP_SUCCESS_PATH = '/verify-email/success';

/**
 * Where a confirmed ORCID sign-up lands: always the success page, so the person
 * sees that their address is verified. The auth return-to cookie is cleared in
 * the same response, so a pending destination travels in the URL instead; the
 * success page validates it again before using it.
 */
export function signupSuccessLocation(
	returnTo: string,
	options: { completeProfile?: boolean } = {}
): string {
	const params = new URLSearchParams();
	if (options.completeProfile) params.set('next', 'complete-profile');
	const destination = hubLoginReturnTo(new URLSearchParams({ from: 'hub-submission', returnTo }));
	if (destination !== '/') params.set('returnTo', destination);
	const query = params.toString();
	return query ? `${SIGNUP_SUCCESS_PATH}?${query}` : SIGNUP_SUCCESS_PATH;
}

/**
 * Target of 'Continue' on the success page. The returnTo query value is
 * attacker-controllable, so it passes the same allow-list as the login
 * return-to; anything else falls back to the home page.
 */
export function signupContinueDestination(params: URLSearchParams): string {
	const returnTo = hubLoginReturnTo(
		new URLSearchParams({ from: 'hub-submission', returnTo: params.get('returnTo') || '' })
	);
	return params.get('next') === 'complete-profile' ? profileReturnTo(returnTo) : returnTo;
}
