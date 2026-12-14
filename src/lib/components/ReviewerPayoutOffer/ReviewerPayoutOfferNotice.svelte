<script lang="ts">
	import Icon from '@iconify/svelte';
	import {
		CONNECT_STRIPE_TO_RECEIVE_MESSAGE,
		describeReviewerPayoutOffer,
		type ReviewerPayoutOffer
	} from '$lib/helpers/reviewerPayoutOffer';

	interface Props {
		/** What this paper pays its reviewers; nothing is shown without one. */
		offer: ReviewerPayoutOffer | null | undefined;
		/** Whether the reviewer already finished Stripe onboarding. */
		accountReady?: boolean;
	}

	let { offer, accountReady = true }: Props = $props();
</script>

{#if offer}
	<div
		class="flex items-start gap-2 rounded-md border border-green-200 bg-green-50 p-3 text-sm text-green-800 dark:border-green-800 dark:bg-green-900/30 dark:text-green-200"
		data-testid="reviewer-payout-offer"
	>
		<Icon icon="mdi:cash-check" class="mt-0.5 shrink-0 text-lg" />
		<div>
			<p class="font-medium">{describeReviewerPayoutOffer(offer)}</p>
			{#if !accountReady}
				<p class="mt-1">
					<a href="/settings/payments" class="underline hover:no-underline">
						{CONNECT_STRIPE_TO_RECEIVE_MESSAGE}
					</a>
				</p>
			{/if}
		</div>
	</div>
{/if}
