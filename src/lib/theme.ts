/**
 * Single source of truth for the colour theme preference.
 *
 * The inline script in src/app.html applies the theme before first paint and
 * cannot import this module, so it repeats the same keys and migration.
 * src/lib/theme.test.ts runs that script to keep the two in sync.
 */

export const THEME_STORAGE_KEY = 'theme';
/** Key written by the old toggle ('true' | 'false'); migrated on first read. */
export const LEGACY_THEME_STORAGE_KEY = 'dark';

export type Theme = 'light' | 'dark';

type ThemeStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const DARK_QUERY = '(prefers-color-scheme: dark)';

function isTheme(value: unknown): value is Theme {
	return value === 'light' || value === 'dark';
}

/**
 * Returns the stored theme, or null when the user never chose one.
 * A value under the legacy key is moved to THEME_STORAGE_KEY.
 */
export function readStoredTheme(storage: ThemeStorage): Theme | null {
	const value = storage.getItem(THEME_STORAGE_KEY);
	if (isTheme(value)) return value;

	const legacy = storage.getItem(LEGACY_THEME_STORAGE_KEY);
	if (legacy !== 'true' && legacy !== 'false') return null;

	const migrated: Theme = legacy === 'true' ? 'dark' : 'light';
	storage.setItem(THEME_STORAGE_KEY, migrated);
	storage.removeItem(LEGACY_THEME_STORAGE_KEY);
	return migrated;
}

/** Stored theme in the browser; null when none is stored or storage is unavailable. */
export function getStoredTheme(): Theme | null {
	try {
		return readStoredTheme(localStorage);
	} catch {
		return null;
	}
}

export function systemTheme(): Theme {
	return window.matchMedia(DARK_QUERY).matches ? 'dark' : 'light';
}

export function applyTheme(theme: Theme): void {
	document.documentElement.classList.toggle('dark', theme === 'dark');
}

/** Applies and stores an explicit choice. */
export function setTheme(theme: Theme): void {
	applyTheme(theme);
	try {
		localStorage.setItem(THEME_STORAGE_KEY, theme);
		localStorage.removeItem(LEGACY_THEME_STORAGE_KEY);
	} catch {
		// Storage can be blocked (private mode, policies); the choice then lasts for this page only.
	}
}

/** Switches to the opposite of the theme on screen and stores it. */
export function toggleTheme(): Theme {
	const next: Theme = document.documentElement.classList.contains('dark') ? 'light' : 'dark';
	setTheme(next);
	return next;
}

/**
 * Follows the operating system theme while the user has no stored choice.
 * Returns a cleanup function.
 */
export function followSystemTheme(): () => void {
	const query = window.matchMedia(DARK_QUERY);
	const onChange = () => {
		if (getStoredTheme() === null) applyTheme(systemTheme());
	};
	query.addEventListener('change', onChange);
	return () => query.removeEventListener('change', onChange);
}
