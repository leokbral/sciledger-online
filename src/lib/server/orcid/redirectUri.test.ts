import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	env: { ORCID_REDIRECT_URI: '', SITE_URL: '', PUBLIC_SITE_URL: '' }
}));

vi.mock('$env/dynamic/private', () => ({ env: mocks.env }));

import { getOrcidRedirectUri } from './redirectUri';

describe('ORCID callback URL for renamed hosts', () => {
	afterEach(() => {
		vi.unstubAllEnvs();
		mocks.env.ORCID_REDIRECT_URI = '';
		mocks.env.SITE_URL = '';
	});

	it('uses the new dev hostname when local configuration still points to the old production host', () => {
		vi.stubEnv('NODE_ENV', 'development');
		mocks.env.ORCID_REDIRECT_URI = 'https://scideep.imd.ufrn.br/orcid/callback';
		expect(getOrcidRedirectUri()).toBe('https://devsciledger.imd.ufrn.br/orcid/callback');
	});

	it('uses the new production hostname when configured in production', () => {
		vi.stubEnv('NODE_ENV', 'production');
		mocks.env.ORCID_REDIRECT_URI = 'https://sciledger.imd.ufrn.br/orcid/callback';
		expect(getOrcidRedirectUri()).toBe('https://sciledger.imd.ufrn.br/orcid/callback');
	});
});
