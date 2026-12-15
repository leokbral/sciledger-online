import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hashEmailChangeToken } from '$lib/server/auth/emailChange';

/**
 * An ORCID-only account asked for an address that already belongs to another
 * account. Opening the link must move the ORCID iD to that account -- and only
 * the iD -- or change nothing at all.
 */

const mocks = vi.hoisted(() => ({
	startMongo: vi.fn(),
	findOne: vi.fn(),
	updateOne: vi.fn(),
	sendEmailChangedNotification: vi.fn(),
	revokeAllUserSessions: vi.fn(),
	respondWithSession: vi.fn()
}));

vi.mock('$lib/db/mongooseConnection', () => ({ start_mongo: mocks.startMongo }));
vi.mock('$lib/db/models/User', () => ({
	default: { findOne: mocks.findOne, updateOne: mocks.updateOne }
}));
vi.mock('$lib/server/auth/emailChange', async () => {
	const actual = await vi.importActual<typeof import('$lib/server/auth/emailChange')>(
		'$lib/server/auth/emailChange'
	);
	return { ...actual, sendEmailChangedNotification: mocks.sendEmailChangedNotification };
});
vi.mock('$lib/server/auth/SessionService', () => ({
	revokeAllUserSessions: mocks.revokeAllUserSessions
}));
vi.mock('$lib/server/auth/authResponse', () => ({
	respondWithSession: mocks.respondWithSession
}));

const TOKEN = 'link-token';
const ORCID = '0000-0001-0002-0003';

function orcidOnlyAccount(overrides: Record<string, unknown> = {}) {
	return {
		id: 'orcid-only',
		orcid: ORCID,
		email: `${ORCID}@orcid.placeholder`,
		firstName: 'Tetsu',
		emailVerified: false,
		pendingEmail: 'tetsu@example.edu',
		pendingEmailTokenHash: hashEmailChangeToken(TOKEN),
		pendingEmailExpiresAt: new Date(Date.now() + 60_000),
		...overrides
	};
}

function existingAccount(overrides: Record<string, unknown> = {}) {
	return {
		id: 'existing',
		email: 'tetsu@example.edu',
		emailVerified: true,
		emailVerifiedAt: new Date('2025-01-01T00:00:00.000Z'),
		...overrides
	};
}

type Account = Record<string, unknown>;
type Query = { email?: string; pendingEmailTokenHash?: string };

function event(accept = 'text/html') {
	const url = new URL(`https://sciledger.online/confirm-email-change?token=${TOKEN}`);
	return { url, request: new Request(url, { headers: { accept } }) };
}

function givenAccounts(source: Account, target: Account) {
	mocks.findOne.mockImplementation(async (query: Query) =>
		query.pendingEmailTokenHash ? source : query.email ? target : null
	);
}

async function callGet(accept?: string) {
	const { GET } = await import('./+server');
	return GET(event(accept) as unknown as Parameters<typeof GET>[0]);
}

describe('GET /confirm-email-change for an ORCID-only account', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.startMongo.mockResolvedValue(undefined);
		mocks.updateOne.mockResolvedValue({ matchedCount: 1 });
		mocks.revokeAllUserSessions.mockResolvedValue({ matchedCount: 1, modifiedCount: 1 });
		mocks.respondWithSession.mockResolvedValue(
			new Response('{}', { headers: { 'set-cookie': 'session=target-session; Path=/' } })
		);
	});

	it('moves the ORCID iD to the account that owns the address and signs in there', async () => {
		const source = orcidOnlyAccount();
		const target = existingAccount();
		givenAccounts(source, target);

		const response = await callGet();

		expect(response.status).toBe(303);
		expect(response.headers.get('location')).toBe('/verify-email/success?linked=orcid');
		expect(response.headers.get('set-cookie')).toContain('session=target-session');

		const [releaseFilter, releaseUpdate] = mocks.updateOne.mock.calls[0];
		expect(releaseFilter).toMatchObject({
			id: 'orcid-only',
			orcid: ORCID,
			pendingEmail: 'tetsu@example.edu',
			pendingEmailTokenHash: hashEmailChangeToken(TOKEN)
		});
		expect(releaseUpdate.$unset).toMatchObject({
			orcid: '',
			orcidAccessToken: '',
			orcidRefreshToken: '',
			pendingEmailTokenHash: ''
		});
		expect(releaseUpdate.$set).toMatchObject({ orcidLinkedToUserId: 'existing' });
		// The ORCID-only account keeps its placeholder: nothing else on it changes.
		expect(releaseUpdate.$set).not.toHaveProperty('email');

		const [attachFilter, attachUpdate] = mocks.updateOne.mock.calls[1];
		expect(attachFilter).toEqual({ id: 'existing', orcid: { $in: [null, ORCID] } });
		expect(attachUpdate.$set).toMatchObject({
			orcid: ORCID,
			emailVerified: true,
			emailVerifiedAt: target.emailVerifiedAt,
			verificationSource: 'orcid_email_confirmed'
		});
		expect(mocks.updateOne).toHaveBeenCalledTimes(2);

		expect(mocks.revokeAllUserSessions).toHaveBeenCalledWith(
			'orcid-only',
			'orcid_linked_to_existing_account'
		);
		expect(mocks.respondWithSession).toHaveBeenCalledWith(
			{ user: target },
			expect.objectContaining({ url: expect.any(URL) })
		);
		expect(mocks.sendEmailChangedNotification).not.toHaveBeenCalled();
	});

	it('answers JSON clients without returning the account document', async () => {
		givenAccounts(orcidOnlyAccount(), existingAccount());

		const response = await callGet('application/json');

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ success: true, linked: true });
		expect(response.headers.get('set-cookie')).toContain('session=target-session');
	});

	it('changes nothing when the existing account already has a different ORCID iD', async () => {
		givenAccounts(orcidOnlyAccount(), existingAccount({ orcid: '0000-0009-0009-0009' }));

		const html = await callGet();
		expect(html.status).toBe(303);
		expect(html.headers.get('location')).toBe('/verify-email/invalid?reason=orcid-in-use');

		const api = await callGet('application/json');
		expect(api.status).toBe(409);

		expect(mocks.updateOne).not.toHaveBeenCalled();
		expect(mocks.revokeAllUserSessions).not.toHaveBeenCalled();
		expect(mocks.respondWithSession).not.toHaveBeenCalled();
	});

	it('treats an already consumed token as invalid and touches no other account', async () => {
		givenAccounts(orcidOnlyAccount(), existingAccount());
		mocks.updateOne.mockResolvedValueOnce({ matchedCount: 0 });

		const response = await callGet();

		expect(response.headers.get('location')).toBe('/verify-email/invalid');
		expect(mocks.updateOne).toHaveBeenCalledTimes(1);
		expect(mocks.respondWithSession).not.toHaveBeenCalled();
	});

	it('gives the iD back when it cannot be attached to the existing account', async () => {
		givenAccounts(orcidOnlyAccount(), existingAccount());
		mocks.updateOne
			.mockResolvedValueOnce({ matchedCount: 1 }) // released
			.mockResolvedValueOnce({ matchedCount: 0 }) // another iD arrived meanwhile
			.mockResolvedValueOnce({ matchedCount: 1 }); // restored

		const response = await callGet();

		expect(response.headers.get('location')).toBe('/verify-email/invalid?reason=orcid-in-use');
		const [restoreFilter, restoreUpdate] = mocks.updateOne.mock.calls[2];
		expect(restoreFilter).toEqual({ id: 'orcid-only', orcidLinkedToUserId: 'existing' });
		expect(restoreUpdate).toEqual({
			$set: { orcid: ORCID },
			$unset: { orcidLinkedToUserId: '', orcidLinkedAt: '' }
		});
		expect(mocks.revokeAllUserSessions).not.toHaveBeenCalled();
		expect(mocks.respondWithSession).not.toHaveBeenCalled();
	});

	it('gives the iD back when attaching throws (for example a duplicate key)', async () => {
		givenAccounts(orcidOnlyAccount(), existingAccount());
		mocks.updateOne
			.mockResolvedValueOnce({ matchedCount: 1 })
			.mockRejectedValueOnce(Object.assign(new Error('E11000'), { code: 11000 }))
			.mockResolvedValueOnce({ matchedCount: 1 });
		const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

		const response = await callGet();

		expect(response.headers.get('location')).toBe('/verify-email/invalid?reason=orcid-in-use');
		expect(mocks.updateOne.mock.calls[2][1].$set).toEqual({ orcid: ORCID });
		consoleError.mockRestore();
	});

	it('never filters by an undefined id on a legacy account without one', async () => {
		const source = orcidOnlyAccount({ id: undefined, _id: 'mongo-id' });
		givenAccounts(source, existingAccount());

		await callGet();

		expect(mocks.updateOne.mock.calls[0][0]).toMatchObject({ _id: 'mongo-id' });
		expect(mocks.updateOne.mock.calls[0][0]).not.toHaveProperty('id');
	});

	it('still refuses an address on another account when the requester is not ORCID-only', async () => {
		givenAccounts(
			orcidOnlyAccount({ orcid: undefined, email: 'someone@example.com' }),
			existingAccount()
		);

		const response = await callGet('application/json');

		expect(response.status).toBe(409);
		expect(mocks.updateOne).not.toHaveBeenCalled();
	});
});
