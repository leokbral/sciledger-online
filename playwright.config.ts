import type { PlaywrightTestConfig } from '@playwright/test';

// Set E2E_BASE_URL to test against an already running server (e.g. `npm run dev`).
const externalBaseURL = process.env.E2E_BASE_URL;

const config: PlaywrightTestConfig = {
	webServer: externalBaseURL
		? undefined
		: {
				command: 'npm run build && npm run preview',
				port: 4173
			},
	use: {
		baseURL: externalBaseURL ?? 'http://localhost:4173'
	},
	testDir: 'tests',
	testMatch: /(.+\.)?(test|spec)\.[jt]s/
};

export default config;
