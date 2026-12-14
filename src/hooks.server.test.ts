import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	findOne: vi.fn(),
	validateSession: vi.fn(),
	renewIfNecessary: vi.fn(),
	startMongo: vi.fn(),
	startJob: vi.fn()
}));

vi.mock('$lib/db/models/User', () => ({ default: { findOne: mocks.findOne } }));
vi.mock('$lib/db/mongo', () => ({ start_mongo: mocks.startMongo }));
vi.mock('$lib/server/jobs/reviewInvitationExpirationJob', () => ({
	startReviewInvitationExpirationJob: mocks.startJob
}));
vi.mock('$lib/server/auth/SessionService', () => ({
	validateSession: mocks.validateSession,
	renewIfNecessary: mocks.renewIfNecessary,
	shouldRenew: () => false,
	shouldTouchSession: () => false,
	touchSession: vi.fn()
}));

async function request(path: string, method = 'GET', user: Record<string, unknown> = {}) {
	mocks.findOne.mockReturnValue({
		select: () => ({
			lean: async () => ({
				id: 'user-1',
				email: 'ada@example.com',
				emailVerified: false,
				firstName: 'Ada',
				...user
			})
		})
	});
	const url = new URL(`https://sciledger.online${path}`);
	const event = {
		url,
		request: new Request(url, { method, headers: { cookie: 'session=token' } }),
		locals: {},
		isDataRequest: false
	} as any;
	const resolve = vi.fn(async () => new Response('application'));
	const { handle } = await import('./hooks.server');
	return { response: await handle({ event, resolve }), resolve };
}

describe('verified contact access gate', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.startMongo.mockResolvedValue(undefined);
		mocks.validateSession.mockResolvedValue({ userId: 'user-1' });
		mocks.renewIfNecessary.mockResolvedValue({ userId: 'user-1' });
	});

	it('redirects an unverified account away from application pages', async () => {
		const { response, resolve } = await request('/publish/inreview/paper-1');
		expect(response.status).toBe(303);
		expect(response.headers.get('location')).toBe('/account/verify-email');
		expect(resolve).not.toHaveBeenCalled();
	});

	it('blocks application API writes on the server', async () => {
		const { response, resolve } = await request('/api/papers/paper-1', 'POST');
		expect(response.status).toBe(403);
		expect(resolve).not.toHaveBeenCalled();
	});

	it('allows verification and sign out while access is blocked', async () => {
		for (const path of ['/account/verify-email', '/api/account/verify-contact', '/logout']) {
			const { response, resolve } = await request(path);
			expect(response.status).toBe(200);
			expect(resolve).toHaveBeenCalled();
		}
	});

	it('lets a real verified contact through', async () => {
		const { response, resolve } = await request('/publish/inreview/paper-1', 'GET', {
			emailVerified: true
		});
		expect(response.status).toBe(200);
		expect(resolve).toHaveBeenCalled();
	});

	it('blocks legacy ORCID addresses marked verified without a SciLedger link', async () => {
		const { response } = await request('/', 'GET', {
			emailVerified: true,
			verificationSource: 'orcid'
		});
		expect(response.status).toBe(303);
	});
});
