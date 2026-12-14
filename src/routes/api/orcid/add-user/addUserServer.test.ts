import { describe, expect, it } from 'vitest';
import { POST } from './+server';

describe('retired ORCID user creation endpoint', () => {
	it('requires authentication', async () => {
		const response = await POST({
			locals: {},
			request: new Request('https://sciledger.online/api/orcid/add-user', { method: 'POST' })
		} as any);
		expect(response.status).toBe(401);
	});

	it('cannot create an account from an unverified ORCID profile', async () => {
		const response = await POST({
			locals: { user: { id: 'user-1' } },
			request: new Request('https://sciledger.online/api/orcid/add-user', {
				method: 'POST',
				body: JSON.stringify({
					orcidProfile: { person: { emails: { email: [{ email: 'ada@example.com' }] } } }
				})
			})
		} as any);
		expect(response.status).toBe(410);
		expect((await response.json()).error).toMatch(/confirmation/i);
	});
});
