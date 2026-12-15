import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { LEGACY_THEME_STORAGE_KEY, THEME_STORAGE_KEY, readStoredTheme } from './theme';

class MemoryStorage {
	private values = new Map<string, string>();
	constructor(initial: Record<string, string> = {}) {
		for (const [key, value] of Object.entries(initial)) this.values.set(key, value);
	}
	getItem(key: string) {
		return this.values.get(key) ?? null;
	}
	setItem(key: string, value: string) {
		this.values.set(key, String(value));
	}
	removeItem(key: string) {
		this.values.delete(key);
	}
	snapshot() {
		return Object.fromEntries(this.values);
	}
}

/** Runs the no-flash script from app.html and reports whether it set the dark class. */
function runAppHtmlScript(initial: Record<string, string>, systemDark: boolean) {
	const html = readFileSync(new URL('../app.html', import.meta.url), 'utf8');
	const script = html.match(/<head>\s*<script>([\s\S]*?)<\/script>/)?.[1];
	if (!script) throw new Error('Theme script not found in app.html');

	const storage = new MemoryStorage(initial);
	const classes = new Set<string>();
	runInNewContext(script, {
		localStorage: storage,
		window: { matchMedia: () => ({ matches: systemDark }) },
		document: {
			documentElement: {
				classList: {
					toggle: (name: string, force: boolean) =>
						force ? classes.add(name) : classes.delete(name)
				}
			}
		}
	});
	return { dark: classes.has('dark'), storage: storage.snapshot() };
}

describe('readStoredTheme', () => {
	it('returns the stored theme', () => {
		expect(readStoredTheme(new MemoryStorage({ theme: 'dark' }))).toBe('dark');
		expect(readStoredTheme(new MemoryStorage({ theme: 'light' }))).toBe('light');
	});

	it('returns null when nothing valid is stored', () => {
		expect(readStoredTheme(new MemoryStorage())).toBeNull();
		expect(readStoredTheme(new MemoryStorage({ theme: 'system' }))).toBeNull();
	});

	it('migrates the legacy key', () => {
		const storage = new MemoryStorage({ dark: 'true' });
		expect(readStoredTheme(storage)).toBe('dark');
		expect(storage.snapshot()).toEqual({ [THEME_STORAGE_KEY]: 'dark' });

		const light = new MemoryStorage({ dark: 'false' });
		expect(readStoredTheme(light)).toBe('light');
		expect(light.snapshot()).toEqual({ [THEME_STORAGE_KEY]: 'light' });
	});

	it('prefers the current key over the legacy one', () => {
		const storage = new MemoryStorage({ theme: 'light', dark: 'true' });
		expect(readStoredTheme(storage)).toBe('light');
	});
});

describe('app.html theme script stays in sync with readStoredTheme', () => {
	const cases: Array<[string, Record<string, string>, boolean]> = [
		['stored dark', { theme: 'dark' }, false],
		['stored light on a dark system', { theme: 'light' }, true],
		['nothing stored, dark system', {}, true],
		['nothing stored, light system', {}, false],
		['legacy dark', { [LEGACY_THEME_STORAGE_KEY]: 'true' }, false],
		['legacy light on a dark system', { [LEGACY_THEME_STORAGE_KEY]: 'false' }, true],
		['invalid value, dark system', { theme: 'system' }, true]
	];

	it.each(cases)('%s', (_name, initial, systemDark) => {
		const expectedStorage = new MemoryStorage(initial);
		const stored = readStoredTheme(expectedStorage);
		const result = runAppHtmlScript(initial, systemDark);

		expect(result.dark).toBe(stored ? stored === 'dark' : systemDark);
		expect(result.storage).toEqual(expectedStorage.snapshot());
	});

	it('falls back to the system theme when storage throws', () => {
		const html = readFileSync(new URL('../app.html', import.meta.url), 'utf8');
		const script = html.match(/<head>\s*<script>([\s\S]*?)<\/script>/)![1];
		let dark = false;
		runInNewContext(script, {
			get localStorage() {
				throw new Error('blocked');
			},
			window: { matchMedia: () => ({ matches: true }) },
			document: {
				documentElement: { classList: { toggle: (_n: string, force: boolean) => (dark = force) } }
			}
		});
		expect(dark).toBe(true);
	});
});
