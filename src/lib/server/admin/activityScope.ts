/**
 * Which slice of the activity feed the administration screen shows. Pure parsing,
 * kept apart from the database queries so routes can read the URL without them.
 */
export const ACTIVITY_SCOPES = ['all', 'sign-ins', 'admin'] as const;
export type ActivityScope = (typeof ACTIVITY_SCOPES)[number];

/** Unknown or missing values mean everything, which is what the screen opens on. */
export function parseActivityScope(value: string | null | undefined): ActivityScope {
	return (ACTIVITY_SCOPES as readonly string[]).includes(String(value))
		? (value as ActivityScope)
		: 'all';
}
