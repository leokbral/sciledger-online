/**
 * Which parts of a user record may leave the server.
 *
 * SECRET_USER_FIELDS are marked `select: false` in UserSchema, so no query or
 * populate returns them unless the code asks for them explicitly with
 * `.select('+field')` (login, password reset, email verification flows).
 *
 * PUBLIC_USER_FIELDS is the allowlist for user lists that pages send to the
 * browser (author pickers, reviewer lists, names on papers). Anything not
 * listed here (date of birth, billing status, Stripe payout data, login
 * history, pending verifications) stays on the server. Add a field here only
 * when a page needs to show it about other users.
 */

export const SECRET_USER_FIELDS = [
	'password',
	'refreshToken',
	'resetPasswordTokenHash',
	'emailVerificationTokenHash',
	'pendingEmailTokenHash',
	'orcidAccessToken',
	'orcidRefreshToken'
] as const;

export const PUBLIC_USER_FIELD_LIST = [
	'id',
	'_id',
	'firstName',
	'lastName',
	'username',
	'email',
	'emailVerified',
	'orcid',
	'profilePictureUrl',
	'institution',
	'position',
	'country',
	'state',
	'bio',
	'roles',
	'performanceReviews',
	'hubs',
	'papers',
	'connections',
	'followers',
	'following',
	'createdAt',
	'updatedAt'
] as const;

/** Mongoose projection string for PUBLIC_USER_FIELD_LIST. */
export const PUBLIC_USER_FIELDS = PUBLIC_USER_FIELD_LIST.join(' ');
