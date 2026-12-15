import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	findOne: vi.fn(),
	select: vi.fn(),
	updateOne: vi.fn(),
	startMongo: vi.fn(),
	sendVerification: vi.fn(),
	sendChange: vi.fn(),
	sendOrcidLink: vi.fn()
}));

vi.mock('$lib/db/mongooseConnection', () => ({ start_mongo: mocks.startMongo }));
vi.mock('$lib/db/models/User', async () => {
	const { selectable } = await import('$lib/testing/selectableQuery');
	return {
		default: { findOne: selectable(mocks.findOne, mocks.select), updateOne: mocks.updateOne }
	};
});
vi.mock('$lib/server/auth/emailVerification', async () => {
	const actual = await vi.importActual<typeof import('$lib/server/auth/emailVerification')>(
		'$lib/server/auth/emailVerification'
	);
	return { ...actual, sendEmailVerification: mocks.sendVerification };
});
vi.mock('$lib/server/auth/emailChange', async () => {
	const actual = await vi.importActual<typeof import('$lib/server/auth/emailChange')>(
		'$lib/server/auth/emailChange'
	);
	return {
		...actual,
		sendEmailChangeConfirmation: mocks.sendChange,
		sendOrcidLinkConfirmation: mocks.sendOrcidLink
	};
});

function user(overrides: Record<string, unknown> = {}): any {
	return {
		id: 'user-1',
		email: 'ada@example.com',
		firstName: 'Ada',
		emailVerified: false,
		save: vi.fn().mockResolvedValue(undefined),
		...overrides
	};
}

function event(body?: unknown) {
	const url = new URL('https://sciledger.online/api/account/verify-contact');
	return {
		locals: { user: { id: 'user-1' } },
		url,
		request: new Request(url, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(body)
		})
	} as any;
}

describe('required contact verification', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.startMongo.mockResolvedValue(undefined);
		mocks.updateOne.mockResolvedValue({ matchedCount: 1 });
		mocks.sendVerification.mockResolvedValue(undefined);
		mocks.sendChange.mockResolvedValue(undefined);
		mocks.sendOrcidLink.mockResolvedValue(undefined);
	});

	it('sends a hashed one-time link to the current unverified address', async () => {
		const account = user();
		mocks.findOne.mockResolvedValue(account);
		const { POST } = await import('./+server');
		const response = await POST(
			event({ email: 'Ada@Example.com', confirmEmail: 'ada@example.com' })
		);
		expect(response.status).toBe(200);
		expect(account.emailVerificationTokenHash).toMatch(/^[a-f0-9]{64}$/);
		expect(account.emailVerified).toBe(false);
		expect(mocks.sendVerification).toHaveBeenCalledWith(
			expect.objectContaining({ to: 'ada@example.com' })
		);
		expect((await response.json()).sentTo).toBe('a***@example.com');
	});

	it('stages a real email for a legacy placeholder account without changing its id or ORCID', async () => {
		const account = user({
			email: '0000-0001-0002-0003@orcid.placeholder',
			orcid: '0000-0001-0002-0003'
		});
		mocks.findOne.mockImplementation(async (query: any) => (query.email ? null : account));
		const { POST } = await import('./+server');
		const response = await POST(
			event({ email: 'ada@example.com', confirmEmail: 'ada@example.com' })
		);
		expect(response.status).toBe(200);
		expect(account.id).toBe('user-1');
		expect(account.orcid).toBe('0000-0001-0002-0003');
		expect(account.email).toContain('@orcid.placeholder');
		expect(account.pendingEmail).toBe('ada@example.com');
		expect(mocks.sendChange).toHaveBeenCalled();
	});

	it.each([
		[{ email: 'invalid', confirmEmail: 'invalid' }, 400],
		[{ email: 'ada@example.com', confirmEmail: 'other@example.com' }, 400],
		[
			{
				email: '0000-0001-0002-0003@orcid.placeholder',
				confirmEmail: '0000-0001-0002-0003@orcid.placeholder'
			},
			400
		]
	])('rejects an invalid contact request', async (body, status) => {
		mocks.findOne.mockResolvedValue(user());
		const { POST } = await import('./+server');
		const response = await POST(event(body));
		expect(response.status).toBe(status);
		expect(mocks.sendVerification).not.toHaveBeenCalled();
	});

	it('refuses an address belonging to another user', async () => {
		mocks.findOne.mockImplementation(async (query: any) =>
			query.email ? user({ id: 'other' }) : user()
		);
		const { POST } = await import('./+server');
		const response = await POST(
			event({ email: 'new@example.com', confirmEmail: 'new@example.com' })
		);
		expect(response.status).toBe(409);
		expect(mocks.sendChange).not.toHaveBeenCalled();
	});

	describe('ORCID-only account asking for an address that is already registered', () => {
		const ORCID = '0000-0001-0002-0003';
		const orcidOnly = () =>
			user({
				email: `${ORCID}@orcid.placeholder`,
				orcid: ORCID,
				firstName: 'Tetsu',
				lastName: 'Sakamoto'
			});

		async function request(addressIsTaken: boolean) {
			const account = orcidOnly();
			mocks.findOne.mockImplementation(async (query: { email?: string }) =>
				query.email ? (addressIsTaken ? user({ id: 'existing' }) : null) : account
			);
			const { POST } = await import('./+server');
			const response = await POST(
				event({ email: 'tetsu@example.edu', confirmEmail: 'tetsu@example.edu' })
			);
			return { account, response, body: await response.json() };
		}

		it('sends the link-specific confirmation instead of refusing', async () => {
			const { account, response } = await request(true);

			expect(response.status).toBe(200);
			expect(account.pendingEmail).toBe('tetsu@example.edu');
			expect(account.orcid).toBe(ORCID);
			expect(mocks.sendChange).not.toHaveBeenCalled();
			expect(mocks.sendOrcidLink).toHaveBeenCalledWith({
				to: 'tetsu@example.edu',
				requesterName: 'Tetsu Sakamoto',
				orcid: ORCID,
				confirmationUrl: expect.stringContaining('/confirm-email-change?token=')
			});
		});

		it('answers exactly as for a free address, so the form reveals nothing', async () => {
			const taken = await request(true);
			vi.clearAllMocks();
			mocks.updateOne.mockResolvedValue({ matchedCount: 1 });
			mocks.sendChange.mockResolvedValue(undefined);
			mocks.sendOrcidLink.mockResolvedValue(undefined);
			const free = await request(false);

			expect(taken.response.status).toBe(free.response.status);
			const withoutTimes = ({ expiresAt: _expiresAt, ...rest }: Record<string, unknown>) => rest;
			expect(withoutTimes(taken.body)).toEqual(withoutTimes(free.body));
			expect(mocks.sendChange).toHaveBeenCalledTimes(1);
		});

		it('keeps the 60-second rate limit', async () => {
			mocks.findOne.mockImplementation(async (query: { email?: string }) =>
				query.email
					? user({ id: 'existing' })
					: user({
							email: `${ORCID}@orcid.placeholder`,
							orcid: ORCID,
							pendingEmailLastSentAt: new Date()
						})
			);
			const { POST } = await import('./+server');
			const response = await POST(
				event({ email: 'tetsu@example.edu', confirmEmail: 'tetsu@example.edu' })
			);

			expect(response.status).toBe(429);
			expect(mocks.sendOrcidLink).not.toHaveBeenCalled();
		});

		it('clears the staged link when the email cannot be sent', async () => {
			mocks.sendOrcidLink.mockRejectedValue(new Error('SMTP down'));
			const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
			const { response } = await request(true);

			expect(response.status).toBe(502);
			expect(mocks.updateOne.mock.calls.at(-1)[1].$unset).toMatchObject({
				pendingEmailTokenHash: ''
			});
			consoleError.mockRestore();
		});
	});

	it('rate limits repeated requests even when the address changes', async () => {
		mocks.findOne.mockResolvedValue(user({ emailVerificationLastSentAt: new Date() }));
		const { POST } = await import('./+server');
		const response = await POST(
			event({ email: 'new@example.com', confirmEmail: 'new@example.com' })
		);
		expect(response.status).toBe(429);
	});

	it('invalidates a current-address token when a replacement address is requested', async () => {
		const account = user({ emailVerificationTokenHash: 'old-hash' });
		mocks.findOne.mockImplementation(async (query: any) => (query.email ? null : account));
		const { POST } = await import('./+server');
		const response = await POST(
			event({ email: 'new@example.com', confirmEmail: 'new@example.com' })
		);
		expect(response.status).toBe(200);
		expect(account.emailVerificationTokenHash).toBeUndefined();
		expect(mocks.updateOne.mock.calls[0][1].$unset).toMatchObject({
			emailVerificationTokenHash: ''
		});
	});

	it('never marks an address verified when SMTP fails', async () => {
		const account = user();
		mocks.findOne.mockResolvedValue(account);
		mocks.sendVerification.mockRejectedValue(new Error('SMTP down'));
		const { POST } = await import('./+server');
		const response = await POST(
			event({ email: 'ada@example.com', confirmEmail: 'ada@example.com' })
		);
		expect(response.status).toBe(502);
		expect(account.emailVerified).toBe(false);
		expect(mocks.updateOne).toHaveBeenCalled();
	});
});
