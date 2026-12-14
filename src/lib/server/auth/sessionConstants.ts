const DAY = 24 * 60 * 60 * 1000;

/**
 * Absolute maximum lifetime of a session, counted from login. Renewals never
 * extend a session past it; after it the user must sign in again.
 */
export const SESSION_DURATION = 30 * DAY;
export const REMEMBER_ME_DURATION = 90 * DAY;

/** A session ends after this long without activity. */
export const SESSION_IDLE_TIMEOUT = 7 * DAY;
export const REMEMBER_ME_IDLE_TIMEOUT = 30 * DAY;

/**
 * Activity slides the inactivity deadline forward at most once per this
 * interval, so active users do not cause a database write on every request.
 */
export const SESSION_RENEW_STEP = 60 * 60 * 1000;
export const SESSION_TOUCH_THROTTLE = 5 * 60 * 1000;

// Maximum number of active (non-revoked, non-expired) sessions a single user
// may hold at once. Once exceeded, the oldest active sessions are deleted --
// the session that was just created is never among them.
export const MAX_ACTIVE_SESSIONS = 10;
