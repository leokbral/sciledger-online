import { beforeEach, describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({}) as Record<string, string | undefined>);
vi.mock('$env/dynamic/private', () => ({ env }));

import { getMinAcceptedReviewers } from './reviewerRequirementsConfig';

beforeEach(() => {
	delete env.MIN_ACCEPTED_REVIEWERS;
	vi.restoreAllMocks();
});

describe('getMinAcceptedReviewers', () => {
	it('defaults to 3 when MIN_ACCEPTED_REVIEWERS is not set', () => {
		expect(getMinAcceptedReviewers()).toBe(3);
	});

	it('reads MIN_ACCEPTED_REVIEWERS', () => {
		env.MIN_ACCEPTED_REVIEWERS = '1';
		expect(getMinAcceptedReviewers()).toBe(1);
	});

	it('warns and uses 3 for an invalid value', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		env.MIN_ACCEPTED_REVIEWERS = '5';

		expect(getMinAcceptedReviewers()).toBe(3);
		expect(warn).toHaveBeenCalledOnce();
	});
});
