<script lang="ts">
	import Icon from '@iconify/svelte';
	import SafeHtml from '$lib/components/SafeHtml/SafeHtml.svelte';
	import ReviewerPayoutOfferNotice from '$lib/components/ReviewerPayoutOffer/ReviewerPayoutOfferNotice.svelte';
	import { toaster } from '$lib/toaster-svelte';
	import type { PageData } from '../../../routes/(app)/notifications/$types';

	type HubInvitation = PageData['hubInvitations'][number];
	type PaperReviewInvitation = PageData['paperReviewInvitations'][number];

	interface Props {
		hubInvitations?: HubInvitation[];
		paperReviewInvitations?: PaperReviewInvitation[];
		payoutAccountReady?: boolean;
	}

	let {
		hubInvitations = [],
		paperReviewInvitations = [],
		payoutAccountReady = false
	}: Props = $props();

	let busyInvite = $state('');

	const dateFormat = new Intl.DateTimeFormat('en-US', {
		month: 'short',
		day: 'numeric',
		year: 'numeric'
	});
	const formatDate = (value: string | Date | undefined) =>
		value ? dateFormat.format(new Date(value)) : '';

	const total = $derived(hubInvitations.length + paperReviewInvitations.length);

	async function respond(url: string, inviteId: string, action: string, accepted: boolean) {
		busyInvite = inviteId;
		try {
			const response = await fetch(url, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ action })
			});
			const result = await response.json().catch(() => ({}));

			if (response.ok) {
				toaster.success({
					title: accepted ? 'Invitation accepted' : 'Invitation declined',
					description: result.message || 'Your response was saved.'
				});
				// Accepting changes roles and notifications server-side; reload to reflect them.
				window.location.reload();
				return;
			}

			const reasons = Array.isArray(result?.reasons) ? result.reasons.join(', ') : '';
			toaster.error({
				title: 'Error',
				description: reasons
					? `${result.error}: ${reasons}`
					: result.error || 'Could not respond to the invitation. Please try again.'
			});
		} catch (error) {
			console.error('Error responding to invitation:', error);
			toaster.error({
				title: 'Error',
				description: 'Could not respond to the invitation. Please try again.'
			});
		} finally {
			busyInvite = '';
		}
	}

	const respondToHub = (invite: HubInvitation, accept: boolean) =>
		respond(
			`/api/reviewer-invitations/${invite._id}`,
			String(invite._id),
			accept ? 'accept' : 'reject',
			accept
		);

	const respondToPaper = (invite: PaperReviewInvitation, accept: boolean) => {
		const id = String(invite.id || invite._id);
		return respond(
			`/api/paper-reviewer-invitations/${id}`,
			id,
			accept ? 'accept' : 'decline',
			accept
		);
	};
</script>

{#snippet actions(id: string, onAccept: () => void, onDecline: () => void)}
	<div class="flex shrink-0 gap-2">
		<button
			type="button"
			class="btn btn-sm preset-filled-primary-500"
			disabled={busyInvite === id}
			onclick={onAccept}
		>
			<Icon icon="mdi:check" class="size-4" />
			Accept
		</button>
		<button
			type="button"
			class="btn btn-sm border border-surface-300 text-surface-700 hover:bg-surface-100 dark:border-surface-600 dark:text-surface-200 dark:hover:bg-surface-800"
			disabled={busyInvite === id}
			onclick={onDecline}
		>
			Decline
		</button>
	</div>
{/snippet}

{#if total > 0}
	<section class="mb-8" aria-labelledby="pending-invitations-title">
		<div class="mb-3 flex items-center gap-2">
			<h2
				id="pending-invitations-title"
				class="text-sm font-semibold text-surface-900 dark:text-surface-50"
			>
				Pending invitations
			</h2>
			<span
				class="rounded-full bg-primary-50 px-2 py-0.5 text-xs font-semibold text-primary-700 dark:bg-primary-500/15 dark:text-primary-300"
			>
				{total}
			</span>
		</div>

		<ul class="space-y-3">
			{#each hubInvitations as invite (invite._id)}
				<li
					class="flex flex-col gap-4 rounded-2xl border border-surface-200 bg-white p-4 sm:flex-row sm:items-center sm:p-5 dark:border-surface-700 dark:bg-surface-900"
				>
					<div class="flex min-w-0 flex-1 items-start gap-3">
						{#if invite.hubId?.logoUrl}
							<img
								src={`/api/images/${invite.hubId.logoUrl}`}
								alt=""
								class="size-10 shrink-0 rounded-xl object-cover"
							/>
						{:else}
							<div
								class="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary-500 text-sm font-semibold text-white"
								aria-hidden="true"
							>
								{invite.hubId?.title?.substring(0, 2).toUpperCase() || 'HB'}
							</div>
						{/if}
						<div class="min-w-0">
							<p class="text-sm font-semibold text-surface-900 dark:text-surface-50">
								Join {invite.hubId?.title || 'a Hub'} as a reviewer
							</p>
							<p class="mt-0.5 text-xs text-surface-500 dark:text-surface-300">
								{invite.hubId?.type || 'Hub'} · Received {formatDate(invite.createdAt)}
							</p>
							{#if invite.hubId?.description}
								<p class="mt-1.5 line-clamp-2 text-sm text-surface-600 dark:text-surface-300">
									{invite.hubId.description}
								</p>
							{/if}
						</div>
					</div>
					{@render actions(
						String(invite._id),
						() => respondToHub(invite, true),
						() => respondToHub(invite, false)
					)}
				</li>
			{/each}

			{#each paperReviewInvitations as invite (invite._id || invite.id)}
				{@const inviteId = String(invite.id || invite._id)}
				<li
					class="rounded-2xl border border-surface-200 bg-white p-4 sm:p-5 dark:border-surface-700 dark:bg-surface-900"
				>
					<div class="flex flex-col gap-4 sm:flex-row sm:items-start">
						<div class="flex min-w-0 flex-1 items-start gap-3">
							<div
								class="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary-50 text-primary-600 dark:bg-primary-500/15 dark:text-primary-300"
								aria-hidden="true"
							>
								<Icon icon="mdi:file-document-edit-outline" class="size-5" />
							</div>
							<div class="min-w-0">
								<p class="text-xs font-medium text-surface-500 dark:text-surface-300">
									Review request · {invite.hubId?.title || 'Unknown Hub'} · Received
									{formatDate(invite.invitedAt || invite.createdAt)}
								</p>
								<p class="mt-1 text-sm font-semibold text-surface-900 dark:text-surface-50">
									<SafeHtml html={invite.paper?.title || 'Untitled paper'} mode="inline" />
								</p>
								{#if invite.paper?.abstract}
									<div class="mt-1.5 line-clamp-3 text-sm text-surface-600 dark:text-surface-300">
										<SafeHtml html={invite.paper.abstract} mode="inline" />
									</div>
								{/if}
								{#if invite.invitedBy}
									<p class="mt-2 text-xs text-surface-500 dark:text-surface-300">
										Invited by {invite.invitedBy.firstName}
										{invite.invitedBy.lastName}
									</p>
								{/if}
							</div>
						</div>
						{@render actions(
							inviteId,
							() => respondToPaper(invite, true),
							() => respondToPaper(invite, false)
						)}
					</div>

					<div class="mt-4 space-y-3 sm:pl-[3.25rem]">
						<ReviewerPayoutOfferNotice
							offer={invite.payoutOffer}
							accountReady={payoutAccountReady}
						/>
						{#if invite.paper?.id}
							<a
								href="/review/paperspool/{invite.paper.id}"
								class="inline-flex items-center gap-1 text-sm font-medium text-primary-700 hover:text-primary-800 dark:text-primary-300 dark:hover:text-primary-200"
							>
								View paper and review details
								<Icon icon="mdi:arrow-right" class="size-4" />
							</a>
						{/if}
					</div>
				</li>
			{/each}
		</ul>
	</section>
{/if}
