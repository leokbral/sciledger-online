import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { describe, expect, it, vi } from 'vitest';

vi.mock('$env/static/private', () => ({
	AUTH_CONFIG_SECRET: 'test-secret'
}));

import {
	BCRYPT_COST,
	MAX_PASSWORD_BYTES,
	PasswordTooLongError,
	detectPasswordHashFormat,
	hashPassword,
	verifyPassword
} from './password';

function legacyHash(password: string, salt = 'test-secret') {
	return crypto.pbkdf2Sync(password, salt, 1000, 64, 'sha512').toString('hex');
}

describe('hashPassword', () => {
	it('produces a bcrypt hash at the configured cost with a per-user salt', async () => {
		const first = await hashPassword('correct-password1');
		const second = await hashPassword('correct-password1');

		expect(detectPasswordHashFormat(first)).toBe('bcrypt');
		expect(bcrypt.getRounds(first)).toBe(BCRYPT_COST);
		// Same password, different salt: the stored values must differ.
		expect(first).not.toBe(second);
	});

	it('refuses passwords bcrypt would silently truncate', async () => {
		await expect(hashPassword('a'.repeat(MAX_PASSWORD_BYTES + 1))).rejects.toBeInstanceOf(
			PasswordTooLongError
		);
		// The limit is in bytes: 24 three-byte characters already fill it.
		await expect(hashPassword('€'.repeat(25))).rejects.toBeInstanceOf(PasswordTooLongError);
	});
});

describe('verifyPassword with bcrypt hashes', () => {
	it('accepts the right password and rejects a wrong one', async () => {
		const stored = await hashPassword('correct-password1');

		await expect(verifyPassword('correct-password1', stored)).resolves.toEqual({
			valid: true,
			needsRehash: false,
			format: 'bcrypt'
		});
		await expect(verifyPassword('wrong-password1', stored)).resolves.toMatchObject({
			valid: false,
			needsRehash: false
		});
	});

	it('asks for a rehash when the stored cost is below the current one', async () => {
		const weaker = await bcrypt.hash('correct-password1', 4);

		await expect(verifyPassword('correct-password1', weaker)).resolves.toEqual({
			valid: true,
			needsRehash: true,
			format: 'bcrypt'
		});
	});

	it('never matches a password longer than bcrypt reads', async () => {
		const prefix = 'p'.repeat(MAX_PASSWORD_BYTES);
		const stored = await bcrypt.hash(prefix, 4);

		const result = await verifyPassword(`${prefix}extra`, stored);
		expect(result.valid).toBe(false);
	});
});

describe('verifyPassword with legacy PBKDF2 hashes', () => {
	it('accepts the right password and flags the hash for upgrade', async () => {
		await expect(
			verifyPassword('correct-password1', legacyHash('correct-password1'))
		).resolves.toEqual({ valid: true, needsRehash: true, format: 'legacy-pbkdf2' });
	});

	it('rejects a wrong password without asking for an upgrade', async () => {
		await expect(
			verifyPassword('wrong-password1', legacyHash('correct-password1'))
		).resolves.toEqual({ valid: false, needsRehash: false, format: 'legacy-pbkdf2' });
	});

	it('rejects hashes made with a different shared salt', async () => {
		const result = await verifyPassword(
			'correct-password1',
			legacyHash('correct-password1', 'another-secret')
		);
		expect(result.valid).toBe(false);
	});

	it('keeps the legacy hash for passwords longer than bcrypt allows', async () => {
		const longPassword = 'L1'.repeat(50);

		await expect(verifyPassword(longPassword, legacyHash(longPassword))).resolves.toEqual({
			valid: true,
			needsRehash: false,
			format: 'legacy-pbkdf2'
		});
	});
});

describe('stored values that are not password hashes', () => {
	it.each([
		['ORCID placeholder (random hex, not a hash)', crypto.randomBytes(32).toString('hex')],
		['missing password', undefined],
		['empty string', ''],
		['plain text', 'correct-password1']
	])('rejects %s', async (_label, stored) => {
		expect(detectPasswordHashFormat(stored)).toBe('unknown');
		await expect(verifyPassword('correct-password1', stored)).resolves.toEqual({
			valid: false,
			needsRehash: false,
			format: 'unknown'
		});
	});

	it('rejects an empty password even against a valid hash', async () => {
		const stored = await hashPassword('correct-password1');
		expect((await verifyPassword('', stored)).valid).toBe(false);
	});
});
