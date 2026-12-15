import crypto from 'crypto';
import { promisify } from 'util';
import bcrypt from 'bcryptjs';
import { AUTH_CONFIG_SECRET } from '$env/static/private';

/**
 * Password hashing for SciLedger.
 *
 * New hashes use bcrypt with a per-user random salt. bcrypt hashes describe
 * themselves (`$2a$`/`$2b$`/`$2y$` + cost + salt), so the stored value marks its
 * own format and needs no extra field.
 *
 * Legacy hashes are 128 hex characters: PBKDF2-SHA512, 1000 iterations, with
 * AUTH_CONFIG_SECRET as a salt shared by every user. They are still accepted on
 * login and replaced with bcrypt once the user signs in successfully.
 */

export const BCRYPT_COST = 12;

/** bcrypt only reads the first 72 bytes of a password and silently drops the rest. */
export const MAX_PASSWORD_BYTES = 72;

export type PasswordHashFormat = 'bcrypt' | 'legacy-pbkdf2' | 'unknown';

export interface PasswordVerification {
	valid: boolean;
	/** True when the stored hash should be replaced with a fresh bcrypt hash. */
	needsRehash: boolean;
	format: PasswordHashFormat;
}

const BCRYPT_PATTERN = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;
const LEGACY_PBKDF2_PATTERN = /^[a-f0-9]{128}$/;

const LEGACY_ITERATIONS = 1000;
const LEGACY_KEY_LENGTH = 64;
const LEGACY_DIGEST = 'sha512';

const pbkdf2 = promisify(crypto.pbkdf2);

export class PasswordTooLongError extends Error {
	constructor() {
		super(`Password must be at most ${MAX_PASSWORD_BYTES} bytes`);
		this.name = 'PasswordTooLongError';
	}
}

export function passwordByteLength(password: string): number {
	return Buffer.byteLength(password, 'utf8');
}

export function fitsBcrypt(password: string): boolean {
	return passwordByteLength(password) <= MAX_PASSWORD_BYTES;
}

export function detectPasswordHashFormat(stored: unknown): PasswordHashFormat {
	if (typeof stored !== 'string') return 'unknown';
	if (BCRYPT_PATTERN.test(stored)) return 'bcrypt';
	if (LEGACY_PBKDF2_PATTERN.test(stored)) return 'legacy-pbkdf2';
	return 'unknown';
}

/** Hashes a new password with bcrypt. Rejects passwords bcrypt would truncate. */
export async function hashPassword(password: string): Promise<string> {
	if (!fitsBcrypt(password)) throw new PasswordTooLongError();
	return bcrypt.hash(password, BCRYPT_COST);
}

async function verifyLegacyPassword(password: string, stored: string): Promise<boolean> {
	const derived = await pbkdf2(
		password,
		AUTH_CONFIG_SECRET,
		LEGACY_ITERATIONS,
		LEGACY_KEY_LENGTH,
		LEGACY_DIGEST
	);
	const expected = Buffer.from(stored, 'hex');
	return expected.length === derived.length && crypto.timingSafeEqual(derived, expected);
}

/** Checks a password against a stored bcrypt or legacy PBKDF2 hash. */
export async function verifyPassword(
	password: string,
	stored: unknown
): Promise<PasswordVerification> {
	const format = detectPasswordHashFormat(stored);

	if (typeof password !== 'string' || password.length === 0 || format === 'unknown') {
		return { valid: false, needsRehash: false, format };
	}

	if (format === 'bcrypt') {
		// Never compare passwords bcrypt would truncate: the extra bytes would be ignored.
		if (!fitsBcrypt(password)) return { valid: false, needsRehash: false, format };
		const valid = await bcrypt.compare(password, stored as string);
		const needsRehash = valid && bcrypt.getRounds(stored as string) < BCRYPT_COST;
		return { valid, needsRehash, format };
	}

	const valid = await verifyLegacyPassword(password, stored as string);
	// A legacy password longer than bcrypt allows keeps its legacy hash until it is reset.
	return { valid, needsRehash: valid && fitsBcrypt(password), format };
}
