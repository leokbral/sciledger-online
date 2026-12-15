import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	startMongo: vi.fn(),
	findOne: vi.fn(),
	select: vi.fn(),
	updateOne: vi.fn(),
	respondWithSession: vi.fn()
}));

vi.mock('$env/static/private', () => ({
	AUTH_CONFIG_SECRET: 'test-secret'
}));

vi.mock('$lib/db/mongooseConnection', () => ({
	start_mongo: mocks.startMongo
}));

vi.mock('$lib/db/models/User', async () => {
	const { selectable } = await import('$lib/testing/selectableQuery');
	return {
		default: { findOne: selectable(mocks.findOne, mocks.select), updateOne: mocks.updateOne }
	};
});

vi.mock('$lib/server/auth/authResponse', () => ({
	respondWithSession: mocks.respondWithSession
}));

function legacyHash(password: string) {
	return crypto.pbkdf2Sync(password, 'test-secret', 1000, 64, 'sha512').toString('hex');
}

function createLoginRequest(rememberMe: boolean) {
	return new Request('https://sciledger.online/login', {
		method: 'POST',
		headers: {
			'content-type': 'application/json'
		},
		body: JSON.stringify({
			login: 'user@example.com',
			password: 'correct-password',
			rememberMe
		})
	});
}

describe('login route persistent sessions', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.startMongo.mockResolvedValue(undefined);
		mocks.updateOne.mockResolvedValue({ acknowledged: true });
		mocks.findOne.mockResolvedValue({
			id: 'user-1',
			email: 'user@example.com',
			emailVerified: true,
			password: legacyHash('correct-password')
		});
		mocks.respondWithSession.mockResolvedValue(
			new Response(JSON.stringify({ user: { id: 'user-1' } }))
		);
	});

	it('creates a normal session when rememberMe is false', async () => {
		const { POST } = await import('./+server');
		const request = createLoginRequest(false);
		const url = new URL(request.url);

		await POST({ request, url } as Parameters<typeof POST>[0]);

		// password is select: false in the schema, so login must ask for it explicitly.
		expect(mocks.select).toHaveBeenCalledWith('+password');
		expect(mocks.respondWithSession).toHaveBeenCalledWith(
			expect.objectContaining({
				user: expect.objectContaining({
					id: 'user-1'
				})
			}),
			expect.objectContaining({
				request,
				url,
				rememberMe: false
			})
		);
	});

	it('creates a rememberMe session when rememberMe is true', async () => {
		const { POST } = await import('./+server');
		const request = createLoginRequest(true);
		const url = new URL(request.url);

		await POST({ request, url } as Parameters<typeof POST>[0]);

		expect(mocks.respondWithSession).toHaveBeenCalledWith(
			expect.objectContaining({
				user: expect.objectContaining({
					id: 'user-1'
				})
			}),
			expect.objectContaining({
				request,
				url,
				rememberMe: true
			})
		);
	});

	it('blocks unverified traditional users without creating a session', async () => {
		mocks.findOne.mockResolvedValue({
			id: 'user-1',
			email: 'user@example.com',
			emailVerified: false,
			verificationSource: 'register',
			password: legacyHash('correct-password')
		});
		const { POST } = await import('./+server');
		const request = createLoginRequest(false);
		const url = new URL(request.url);

		const response = await POST({ request, url } as Parameters<typeof POST>[0]);
		const body = await response.json();

		expect(response.status).toBe(403);
		expect(body).toEqual({
			emailVerificationRequired: true,
			email: 'user@example.com',
			redirectTo: '/verify-email/pending?email=user%40example.com'
		});
		expect(mocks.respondWithSession).not.toHaveBeenCalled();
	});

	it('normalizes the email login field (trim + lowercase) before querying', async () => {
		const { POST } = await import('./+server');
		const request = new Request('https://sciledger.online/login', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({
				login: '  User@Example.COM  ',
				password: 'correct-password',
				rememberMe: false
			})
		});
		const url = new URL(request.url);

		await POST({ request, url } as Parameters<typeof POST>[0]);

		expect(mocks.findOne).toHaveBeenCalledWith({
			$or: [{ email: 'user@example.com' }, { username: 'User@Example.COM' }]
		});
	});

	it('does not block non-register users with legacy unverified state', async () => {
		mocks.findOne.mockResolvedValue({
			id: 'user-1',
			email: 'user@example.com',
			emailVerified: false,
			password: legacyHash('correct-password')
		});
		const { POST } = await import('./+server');
		const request = createLoginRequest(false);
		const url = new URL(request.url);

		await POST({ request, url } as Parameters<typeof POST>[0]);

		expect(mocks.respondWithSession).toHaveBeenCalled();
	});
});

describe('login route password hash upgrade', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.startMongo.mockResolvedValue(undefined);
		mocks.updateOne.mockResolvedValue({ acknowledged: true });
		mocks.respondWithSession.mockResolvedValue(
			new Response(JSON.stringify({ user: { id: 'user-1' } }))
		);
	});

	async function login(password = 'correct-password') {
		const { POST } = await import('./+server');
		const request = new Request('https://sciledger.online/login', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ login: 'user@example.com', password, rememberMe: false })
		});
		return POST({ request, url: new URL(request.url) } as Parameters<typeof POST>[0]);
	}

	it('replaces a legacy PBKDF2 hash with bcrypt after a successful login', async () => {
		mocks.findOne.mockResolvedValue({
			_id: 'mongo-id-1',
			id: 'user-1',
			email: 'user@example.com',
			emailVerified: true,
			password: legacyHash('correct-password')
		});

		await login();

		expect(mocks.respondWithSession).toHaveBeenCalled();
		expect(mocks.updateOne).toHaveBeenCalledTimes(1);
		const [filter, update] = mocks.updateOne.mock.calls[0];
		expect(filter).toEqual({ _id: 'mongo-id-1' });
		const upgraded = update.$set.password as string;
		expect(upgraded).toMatch(/^\$2[aby]\$12\$/);
		await expect(bcrypt.compare('correct-password', upgraded)).resolves.toBe(true);
	});

	it('does not touch a bcrypt hash that is already current', async () => {
		mocks.findOne.mockResolvedValue({
			id: 'user-1',
			email: 'user@example.com',
			emailVerified: true,
			password: await bcrypt.hash('correct-password', 12)
		});

		await login();

		expect(mocks.respondWithSession).toHaveBeenCalled();
		expect(mocks.updateOne).not.toHaveBeenCalled();
	});

	it('does not upgrade or sign in when the password is wrong', async () => {
		mocks.findOne.mockResolvedValue({
			id: 'user-1',
			email: 'user@example.com',
			emailVerified: true,
			password: legacyHash('correct-password')
		});

		const response = await login('wrong-password');

		expect(response.status).toBe(401);
		expect(mocks.updateOne).not.toHaveBeenCalled();
		expect(mocks.respondWithSession).not.toHaveBeenCalled();
	});

	it('still signs the user in when saving the upgraded hash fails', async () => {
		mocks.findOne.mockResolvedValue({
			id: 'user-1',
			email: 'user@example.com',
			emailVerified: true,
			password: legacyHash('correct-password')
		});
		mocks.updateOne.mockRejectedValue(new Error('database unavailable'));
		const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

		await login();

		expect(mocks.updateOne).toHaveBeenCalledWith({ id: 'user-1' }, expect.anything());
		expect(mocks.respondWithSession).toHaveBeenCalled();
		consoleError.mockRestore();
	});
});
