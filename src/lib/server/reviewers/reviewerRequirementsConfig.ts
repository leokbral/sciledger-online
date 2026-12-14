import { env } from '$env/dynamic/private';
import {
	DEFAULT_MIN_ACCEPTED_REVIEWERS,
	MAX_MIN_ACCEPTED_REVIEWERS,
	parseMinAcceptedReviewers
} from '$lib/helpers/reviewerRequirements';

let warnedAboutInvalidValue = false;

/**
 * Platform-wide minimum of accepted reviewers before "Submit to Review"
 * (MIN_ACCEPTED_REVIEWERS, default 3). Per-Hub values may come later.
 */
export function getMinAcceptedReviewers(): number {
	const raw = env.MIN_ACCEPTED_REVIEWERS;
	const value = parseMinAcceptedReviewers(raw);

	if (raw && String(raw).trim() !== String(value) && !warnedAboutInvalidValue) {
		warnedAboutInvalidValue = true;
		console.warn(
			`MIN_ACCEPTED_REVIEWERS must be an integer from 1 to ${MAX_MIN_ACCEPTED_REVIEWERS}; ` +
				`using ${DEFAULT_MIN_ACCEPTED_REVIEWERS}.`
		);
	}
	return value;
}
