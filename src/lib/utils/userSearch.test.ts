import { describe, expect, it } from 'vitest';
import { filterUsersBySearch, normalizeSearchText, parseSearchTerms } from './userSearch';

const users = [
	{ id: '1', firstName: 'Mariana', lastName: 'Costa', email: 'mari@ufpb.br', institution: 'UFPB' },
	{ id: '2', firstName: 'Ana', lastName: 'Souza', email: 'ana@ufrn.br', institution: 'UFRN' },
	{ id: '3', firstName: 'João', lastName: 'Lima', username: '@jlima', institution: 'USP' },
	{ id: '4', firstName: 'Bruno', lastName: 'Ana', institution: 'UFRN' }
];

const ids = (list: { id: string }[]) => list.map((user) => user.id);

describe('userSearch', () => {
	it('normalizes accents, case and spacing', () => {
		expect(normalizeSearchText('  JOÃO ')).toBe('joao');
		expect(parseSearchTerms(' Ana   UFRN ')).toEqual(['ana', 'ufrn']);
	});

	it('keeps everyone, sorted by name, for an empty query', () => {
		expect(ids(filterUsersBySearch(users, ''))).toEqual(['2', '4', '3', '1']);
	});

	it('finds names regardless of accents', () => {
		expect(ids(filterUsersBySearch(users, 'joao'))).toEqual(['3']);
	});

	it('ranks word-prefix matches before mid-word matches', () => {
		expect(ids(filterUsersBySearch(users, 'ana'))).toEqual(['2', '4', '1']);
	});

	it('requires every term to match', () => {
		expect(ids(filterUsersBySearch(users, 'ana ufrn'))).toEqual(['2', '4']);
		expect(ids(filterUsersBySearch(users, 'ana usp'))).toEqual([]);
	});

	it('matches the full name across first and last name', () => {
		expect(ids(filterUsersBySearch(users, 'ana sou'))).toEqual(['2']);
		expect(ids(filterUsersBySearch(users, 'joao lima'))).toEqual(['3']);
	});

	it('searches username, email and institution', () => {
		expect(ids(filterUsersBySearch(users, 'jlima'))).toEqual(['3']);
		expect(ids(filterUsersBySearch(users, 'ufpb'))).toEqual(['1']);
	});
});
