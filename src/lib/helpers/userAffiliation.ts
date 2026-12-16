/**
 * A person's affiliation as one line: "Position at Institution", or whichever of
 * the two exists. Empty when neither does, so callers can hide the line instead
 * of showing placeholders such as "No position at No institution".
 */
export function formatAffiliation(
	user: { position?: unknown; institution?: unknown } | null | undefined
): string {
	return [user?.position, user?.institution]
		.map((value) => (typeof value === 'string' ? value.trim() : ''))
		.filter(Boolean)
		.join(' at ');
}
