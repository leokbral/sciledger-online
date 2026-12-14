<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import SafeHtml from '$lib/components/SafeHtml/SafeHtml.svelte';
	import StatusBadge from '$lib/components/Settings/StatusBadge.svelte';

	type RetryablePayout = {
		paperId: string;
		paperTitle: string;
		payoutStatus: 'failed' | 'pending_connect';
		failureReason: string | null;
	};

	interface Props {
		payouts: RetryablePayout[];
		/** Called after a payout went through, so the page can refresh its totals. */
		onPaid?: () => void | Promise<void>;
	}

	let { payouts, onPaid }: Props = $props();

	let retryingPaperId = $state<string | null>(null);
	let results = $state<Record<string, { ok: boolean; message: string }>>({});

	async function retryPayout(paperId: string) {
		retryingPaperId = paperId;
		try {
			const response = await fetch('/api/stripe/reviewer-payout', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ paperId })
			});
			const payload = await response.json().catch(() => ({}));
			results = {
				...results,
				[paperId]: response.ok
					? { ok: true, message: payload.message || 'Payout processed.' }
					: { ok: false, message: payload.error || 'Payout could not be processed.' }
			};
			// A paid payout leaves this list; the page refreshes its totals.
			if (response.ok) {
				await invalidateAll();
				await onPaid?.();
			}
		} catch {
			results = {
				...results,
				[paperId]: { ok: false, message: 'Network error. Please try again.' }
			};
		} finally {
			retryingPaperId = null;
		}
	}
</script>

{#if payouts.length > 0}
	<div class="space-y-2" data-testid="retryable-payouts">
		<h3 class="text-sm font-semibold">Payouts to retry</h3>
		{#each payouts as payout (payout.paperId)}
			<div class="flex flex-wrap items-start justify-between gap-3 rounded-md border p-3">
				<div class="min-w-0 flex-1 space-y-1">
					<p class="text-sm font-medium">
						<SafeHtml html={payout.paperTitle} mode="inline" />
					</p>
					<StatusBadge
						label={payout.payoutStatus === 'pending_connect' ? 'Waiting for Stripe' : 'Failed'}
						tone={payout.payoutStatus === 'pending_connect' ? 'warning' : 'error'}
					/>
					{#if payout.failureReason}
						<p class="text-xs text-surface-600-400">{payout.failureReason}</p>
					{/if}
					{#if results[payout.paperId]}
						<p
							class="text-xs {results[payout.paperId].ok
								? 'text-success-700-300'
								: 'text-error-700-300'}"
							role="status"
						>
							{results[payout.paperId].message}
						</p>
					{/if}
				</div>
				<button
					class="btn btn-sm preset-filled"
					onclick={() => retryPayout(payout.paperId)}
					disabled={retryingPaperId !== null}
				>
					{retryingPaperId === payout.paperId ? 'Retrying…' : 'Retry payout'}
				</button>
			</div>
		{/each}
	</div>
{/if}
