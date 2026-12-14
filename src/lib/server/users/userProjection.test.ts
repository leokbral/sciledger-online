import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { UserSchema } from '$lib/db/schemas/UserSchema';
import { PUBLIC_USER_FIELD_LIST, SECRET_USER_FIELDS } from './userProjection';

const srcRoot = fileURLToPath(new URL('../../../', import.meta.url));

/** Fields about another user that must never be sent to the browser. */
const PRIVATE_USER_FIELDS = [
	...SECRET_USER_FIELDS,
	'dob',
	'resetPasswordExpiresAt',
	'emailVerificationExpiresAt',
	'pendingEmail',
	'pendingEmailExpiresAt',
	'orcidTokenExpiry',
	'reviewerPayments',
	'billingStatus',
	'billingStatusReason',
	'firstLoginAt',
	'lastLoginAt'
];

function serverFiles(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);
		if (statSync(path).isDirectory()) return serverFiles(path);
		return /\.(ts|js)$/.test(name) && !/\.test\.ts$/.test(name) ? [path] : [];
	});
}

describe('user secrets', () => {
	it.each(SECRET_USER_FIELDS)('hides %s from queries by default (select: false)', (field) => {
		expect(UserSchema.path(field)?.options?.select).toBe(false);
	});

	it('keeps private fields out of the public projection', () => {
		for (const field of PRIVATE_USER_FIELDS) {
			expect(PUBLIC_USER_FIELD_LIST).not.toContain(field);
		}
	});

	it('never loads every user without a projection', () => {
		const unprojected = serverFiles(srcRoot)
			.filter((path) =>
				/Users\.find\(\{\}(?:,\s*\{\})?\)\s*\.(?:lean|exec)\(/.test(readFileSync(path, 'utf8'))
			)
			.map((path) => relative(srcRoot, path));

		expect(unprojected).toEqual([]);
	});
});
