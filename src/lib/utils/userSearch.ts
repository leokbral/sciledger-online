/**
 * Search-as-you-type over a list of users already loaded on the page.
 * Accent and case insensitive ("joao" finds "João"), every typed term must
 * match some field ("ana ufrn"), and names starting with the term rank first.
 */

type SearchableUser = {
	firstName?: unknown;
	lastName?: unknown;
	username?: unknown;
	email?: unknown;
	institution?: unknown;
};

const SEARCH_FIELDS = ['firstName', 'lastName', 'username', 'email', 'institution'] as const;

/** Lowercase and strip accents, so "João" and "joao" compare equal. */
export function normalizeSearchText(value: unknown): string {
	return String(value ?? '')
		.normalize('NFD')
		.replace(/\p{Diacritic}/gu, '')
		.toLowerCase()
		.trim();
}

/** "  Ana   UFRN " -> ["ana", "ufrn"] */
export function parseSearchTerms(query: unknown): string[] {
	return normalizeSearchText(query).split(/\s+/).filter(Boolean);
}

function searchableValues(user: SearchableUser): string[] {
	const fullName = `${user?.firstName ?? ''} ${user?.lastName ?? ''}`;
	return [fullName, ...SEARCH_FIELDS.map((field) => user?.[field])]
		.map(normalizeSearchText)
		.filter(Boolean);
}

export function matchesSearchTerms(user: SearchableUser, terms: string[]): boolean {
	const values = searchableValues(user);
	return terms.every((term) => values.some((value) => value.includes(term)));
}

/** Higher is better: a term starting a word counts more than one inside it. */
export function searchScore(user: SearchableUser, terms: string[]): number {
	const words = searchableValues(user).flatMap((value) => value.split(/[\s@._-]+/));
	return terms.reduce(
		(score, term) => score + (words.some((word) => word.startsWith(term)) ? 2 : 1),
		0
	);
}

function displayName(user: SearchableUser) {
	return `${user?.firstName ?? ''} ${user?.lastName ?? ''}`.trim();
}

/** Users matching the query, best matches first. An empty query keeps everyone, by name. */
export function filterUsersBySearch<T extends SearchableUser>(users: T[], query: unknown): T[] {
	const terms = parseSearchTerms(query);
	return users
		.filter((user) => matchesSearchTerms(user, terms))
		.map((user) => ({ user, score: searchScore(user, terms) }))
		.sort((a, b) => b.score - a.score || displayName(a.user).localeCompare(displayName(b.user)))
		.map(({ user }) => user);
}
