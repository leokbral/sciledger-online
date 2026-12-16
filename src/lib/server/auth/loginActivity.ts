/**
 * Activity type written on every successful sign-in (see respondWithSession) and
 * read by the administration "Sign-ins" filter. Kept in its own module so the
 * admin queries do not import the session code.
 */
export const LOGIN_ACTIVITY_TYPE = 'auth.login';
