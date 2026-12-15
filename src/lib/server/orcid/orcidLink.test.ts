import { describe, expect, it } from 'vitest';
import {
	ORCID_LINK_VERIFICATION_SOURCE,
	buildOrcidLinkFields,
	canLinkOrcidTo,
	isOrcidOnlyAccount
} from './orcidLink';

const ORCID = '0000-0001-0002-0003';

describe('isOrcidOnlyAccount', () => {
	it('is true only for an ORCID account still on the placeholder address', () => {
		expect(isOrcidOnlyAccount({ orcid: ORCID, email: `${ORCID}@orcid.placeholder` })).toBe(true);
		expect(isOrcidOnlyAccount({ orcid: ORCID, email: 'ada@example.com' })).toBe(false);
		expect(isOrcidOnlyAccount({ email: `${ORCID}@orcid.placeholder` })).toBe(false);
		expect(isOrcidOnlyAccount({ orcid: ORCID })).toBe(false);
	});
});

describe('canLinkOrcidTo', () => {
	it('allows an account without an iD or with the same iD', () => {
		expect(canLinkOrcidTo({}, ORCID)).toBe(true);
		expect(canLinkOrcidTo({ orcid: null }, ORCID)).toBe(true);
		expect(canLinkOrcidTo({ orcid: ORCID }, ORCID)).toBe(true);
	});

	it('refuses an account that already holds a different iD', () => {
		expect(canLinkOrcidTo({ orcid: '0000-0009-0009-0009' }, ORCID)).toBe(false);
	});
});

describe('buildOrcidLinkFields', () => {
	const now = new Date('2026-12-15T12:00:00.000Z');

	it('attaches the iD and marks the confirmed address verified', () => {
		expect(buildOrcidLinkFields({}, ORCID, now)).toEqual({
			orcid: ORCID,
			emailVerified: true,
			emailVerifiedAt: now,
			verificationSource: ORCID_LINK_VERIFICATION_SOURCE,
			updatedAt: now.toISOString()
		});
	});

	it('keeps an earlier verification date', () => {
		const earlier = new Date('2025-01-01T00:00:00.000Z');
		expect(buildOrcidLinkFields({ emailVerifiedAt: earlier }, ORCID, now).emailVerifiedAt).toBe(
			earlier
		);
	});
});
