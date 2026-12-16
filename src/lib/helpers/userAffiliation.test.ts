import { describe, expect, it } from 'vitest';
import { formatAffiliation } from './userAffiliation';

describe('formatAffiliation', () => {
	it('joins position and institution', () => {
		expect(formatAffiliation({ position: 'Professor', institution: 'UFRN' })).toBe(
			'Professor at UFRN'
		);
	});

	it('shows whichever of the two exists', () => {
		expect(formatAffiliation({ position: 'Professor' })).toBe('Professor');
		expect(formatAffiliation({ institution: 'UFRN' })).toBe('UFRN');
	});

	it('is empty when neither exists, so the line can be hidden', () => {
		expect(formatAffiliation({})).toBe('');
		expect(formatAffiliation({ position: '', institution: '' })).toBe('');
		expect(formatAffiliation(null)).toBe('');
		expect(formatAffiliation(undefined)).toBe('');
	});

	it('treats blank or non-text values as missing and trims the rest', () => {
		expect(formatAffiliation({ position: '   ', institution: ' UFRN ' })).toBe('UFRN');
		expect(formatAffiliation({ position: 42, institution: null })).toBe('');
	});
});
