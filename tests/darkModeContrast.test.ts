/**
 * Dark mode contrast check.
 *
 * Signs in, forces the dark theme and fails when visible text on the main
 * routes has a WCAG contrast ratio below MIN_RATIO against its background.
 *
 * Required environment (the main check is skipped without credentials):
 *   E2E_LOGIN     email or username of an existing, verified test user
 *   E2E_PASSWORD  that user's password
 * Optional:
 *   E2E_BASE_URL  run against an already running server (e.g. http://localhost:5173)
 */
import { expect, test, type Page } from '@playwright/test';
import { auditContrast, type ContrastAudit } from './helpers/contrast';

const MIN_RATIO = 3;

const STATIC_ROUTES = [
	'/',
	'/publish',
	'/review',
	'/hub',
	'/notifications',
	'/policies',
	'/policies/author-statement',
	'/policies/conflict-of-interest',
	'/policies/data-sharing',
	'/policies/generative-ai',
	'/policies/open-access',
	'/policies/publication-withdrawal',
	'/policies/publishing-ethics',
	'/policies/submission-withdrawal',
	'/help',
	'/help/about',
	'/help/how-to-submit',
	'/help/support',
	'/settings/account',
	'/settings/notifications',
	'/settings/payments',
	'/settings/security',
	'/settings/reviewer'
];

async function auditRoute(page: Page, route: string): Promise<ContrastAudit> {
	const response = await page.goto(route);
	expect(response?.status(), `${route} should load`).toBeLessThan(400);
	await page.waitForLoadState('networkidle');
	await expect(page.locator('html')).toHaveClass(/\bdark\b/);
	return page.evaluate(auditContrast, { minRatio: MIN_RATIO });
}

function formatIssues(route: string, audit: ContrastAudit): string {
	return [
		`${route}: ${audit.issues.length} text element(s) below ${MIN_RATIO}:1`,
		...audit.issues.map(
			(i) => `  ${i.ratio}:1  "${i.text}"  ${i.color} on ${i.background}  <${i.element}>`
		)
	].join('\n');
}

test.describe('contrast audit helper', () => {
	test('flags low-contrast text and accepts readable text', async ({ page }) => {
		await page.setContent(`
			<body style="background:#111827;margin:0">
				<p id="ok" style="color:#f9fafb">Readable text</p>
				<p id="bad" style="color:#1f2937">Invisible text</p>
				<div style="background:rgba(255,255,255,.9)"><p style="color:#111827">Dark on light card</p></div>
				<p style="color:#1f2937" aria-hidden="true">Decorative text</p>
				<p style="color:#1f2937">🔓</p>
			</body>
		`);
		const audit = await page.evaluate(auditContrast, { minRatio: MIN_RATIO });
		expect(audit.issues.map((i) => i.text)).toEqual(['Invisible text']);
		expect(audit.checked).toBe(3);
	});
});

test.describe('dark mode contrast', () => {
	const login = process.env.E2E_LOGIN;
	const password = process.env.E2E_PASSWORD;

	test.skip(!login || !password, 'Set E2E_LOGIN and E2E_PASSWORD to run the dark mode audit');

	test.beforeEach(async ({ page }) => {
		await page.addInitScript(() => localStorage.setItem('theme', 'dark'));
		const response = await page.request.post('/login', {
			data: { login, password, rememberMe: false }
		});
		expect(response.ok(), 'test user should sign in').toBeTruthy();
	});

	test('main routes keep readable text contrast', async ({ page }) => {
		test.setTimeout(180_000);
		const routes = [...STATIC_ROUTES];

		// Hub workspace URLs depend on data; take the first Hub the user can open.
		await page.goto('/hub');
		await page.waitForLoadState('networkidle');
		const hubRoute = await page.evaluate(() => {
			const links = [...document.querySelectorAll<HTMLAnchorElement>('a[href]')];
			const view = links.find((a) => a.pathname.startsWith('/hub/view/'));
			if (view) return view.pathname;
			const submit = links.find(
				(a) => a.pathname === '/publish/new' && a.search.includes('hubId=')
			);
			const hubId = submit ? new URL(submit.href).searchParams.get('hubId') : null;
			return hubId ? `/hub/view/${hubId}` : null;
		});
		if (hubRoute) routes.push(hubRoute);

		const failures: string[] = [];
		for (const route of routes) {
			const audit = await auditRoute(page, route);
			if (audit.issues.length) failures.push(formatIssues(route, audit));
		}

		expect(failures, failures.join('\n\n')).toEqual([]);
	});
});
