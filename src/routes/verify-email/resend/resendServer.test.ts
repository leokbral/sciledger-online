import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hashEmailVerificationToken } from '$lib/server/auth/emailVerification';

const mocks = vi.hoisted(() => ({
	startMongo: vi.fn(),
	findOneAndUpdate: vi.fn(),
	updateOne: vi.fn(),
	send: vi.fn()
}));

vi.mock('$env/dynamic/private', () => ({ env: { SITE_URL: 'https://sciledger.imd.ufrn.br' } }));
vi.mock('$lib/db/mongooseConnection', () => ({ start_mongo: mocks.startMongo }));
vi.mock('$lib/db/models/User', () => ({
	default: {
		findOneAndUpdate: mocks.findOneAndUpdate,
		updateOne: mocks.updateOne
	}
}));
vi.mock('$lib/server/auth/emailVerification', async () => {
	const actual = await vi.importActual<typeof import('$lib/server/auth/emailVerification')>(
		'$lib/server/auth/emailVerification'
	);
	return { ...actual, sendEmailVerification: mocks.send };
});

function event(email: unknown) {
	const url = new URL('https://sciledger.imd.ufrn.br/verify-email/resend');
	return {
		url,
		request: new Request(url, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ email })
		})
	} as any;
}

describe('registration verification resend', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.startMongo.mockResolvedValue(undefined);
		mocks.findOneAndUpdate.mockResolvedValue(null);
		mocks.updateOne.mockResolvedValue({ matchedCount: 1 });
		mocks.send.mockResolvedValue(undefined);
	});

	it('returns the same response for an unknown address and a rate-limited account', async () => {
		const { POST } = await import('./+server');
		const unknown = await POST(event('unknown@example.com'));
		const limited = await POST(event('known@example.com'));
		expect(unknown.status).toBe(200);
		expect(await unknown.json()).toEqual(await limited.json());
		expect(mocks.send).not.toHaveBeenCalled();
	});

	it('validates email before connecting to MongoDB', async () => {
		const { POST } = await import('./+server');
		const response = await POST(event('invalid'));
		expect(response.status).toBe(400);
		expect(mocks.startMongo).not.toHaveBeenCalled();
	});

	it('atomically replaces the token for an eligible normalized address', async () => {
		mocks.findOneAndUpdate.mockResolvedValue({
			id: 'user-1',
			email: 'ada@example.com',
			firstName: 'Ada'
		});
		const { POST } = await import('./+server');
		const response = await POST(event('  ADA@EXAMPLE.COM '));
		expect(response.status).toBe(200);
		const [filter, update, options] = mocks.findOneAndUpdate.mock.calls[0];
		expect(filter).toMatchObject({
			email: 'ada@example.com',
			emailVerified: false,
			verificationSource: 'register'
		});
		expect(filter.$or).toHaveLength(2);
		expect(options).toEqual({ new: false, projection: '+emailVerificationTokenHash' });
		const link = mocks.send.mock.calls[0][0].verificationUrl;
		expect(link).toContain('https://sciledger.imd.ufrn.br/verify-email?token=');
		const token = new URL(link).searchParams.get('token') || '';
		expect(hashEmailVerificationToken(token)).toBe(update.$set.emailVerificationTokenHash);
	});

	it('restores the previous token and returns a retryable error after SMTP failure', async () => {
		const previous = {
			emailVerificationTokenHash: hashEmailVerificationToken('old-token'),
			emailVerificationExpiresAt: new Date('2026-12-01T12:00:00Z'),
			emailVerificationLastSentAt: new Date('2026-01-01T12:00:00Z')
		};
		mocks.findOneAndUpdate.mockResolvedValue({
			id: 'user-1',
			email: 'ada@example.com',
			firstName: 'Ada',
			...previous
		});
		mocks.send.mockRejectedValue(new Error('SMTP down'));
		const { POST } = await import('./+server');
		const response = await POST(event('ada@example.com'));
		expect(response.status).toBe(503);
		expect(await response.json()).toMatchObject({ code: 'email_delivery_failed' });
		expect(mocks.updateOne).toHaveBeenCalledWith(
			expect.objectContaining({ email: 'ada@example.com', emailVerified: false }),
			{ $set: previous }
		);
	});

	it('clears the new token and cooldown after failed delivery with no previous token', async () => {
		mocks.findOneAndUpdate.mockResolvedValue({
			id: 'user-1',
			email: 'ada@example.com',
			firstName: 'Ada'
		});
		mocks.send.mockRejectedValue(new Error('SMTP down'));
		const { POST } = await import('./+server');
		await POST(event('ada@example.com'));
		expect(mocks.updateOne).toHaveBeenCalledWith(expect.anything(), {
			$unset: {
				emailVerificationTokenHash: '',
				emailVerificationExpiresAt: '',
				emailVerificationLastSentAt: ''
			}
		});
	});

	it('reports database failure without exposing details', async () => {
		mocks.startMongo.mockRejectedValue(new Error('Database unavailable'));
		const { POST } = await import('./+server');
		const response = await POST(event('ada@example.com'));
		expect(response.status).toBe(500);
		expect(await response.json()).toMatchObject({ code: 'verification_unavailable' });
	});
});
