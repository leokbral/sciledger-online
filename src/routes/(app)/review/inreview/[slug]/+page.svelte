<script lang="ts">
	import { goto } from '$app/navigation';
	import PlatformAdminNotice from '$lib/components/PlatformAdmin/PlatformAdminNotice.svelte';
	import PaperReviewPage from '$lib/Pages/Paper/PaperReviewPage.svelte';
	import type { Paper } from '$lib/types/Paper';
	import type { User } from '$lib/types/User';
	import type { MessageFeed } from '$lib/types/MessageFeed';
	//import type { PaperPublishStoreData } from '$lib/types/PaperPublishStoreData';
	import type { PageData } from './$types';

	interface Props {
		data: PageData;
	}

	let { data }: Props = $props();

	let paper = $derived(data.paper as Paper);
	let currentUser = $derived(data.user as User);
	let messageFeed = $derived(data.messageFeed as MessageFeed);
	let reviewAssignments = $derived(data.reviewAssignments);
	let isHubOwner = $derived(data.isHubOwner || false);

	async function handleReviewSubmitted(event: CustomEvent) {
		const { paperId } = event.detail;
		try {
			const response = await fetch(`/review/inreview/${paperId}`, {
				method: 'PATCH',
				headers: {
					'Content-Type': 'application/json'
				},
				body: JSON.stringify({
					reviewerId: (currentUser as User).id // Envia o id do revisor atual
				})
			});
			if (response.ok) {
				await goto('/');
			} else {
				const errorData = await response.json();
				console.error('Error updating paper status:', errorData);
				alert('Review submitted but failed to update paper status');
			}
		} catch (error) {
			console.error('Error:', error);
			alert('Review submitted but an error occurred during status update');
		}
	}
</script>

{#if data.isSuperUserView}
	<div class="mx-auto max-w-5xl px-4 pt-6">
		<PlatformAdminNotice view="reviewer" />
	</div>
{/if}

{#key `${paper.id}:${data.reviewerPreview === true}`}
	<PaperReviewPage
		on:reviewSubmitted={handleReviewSubmitted}
		{paper}
		{currentUser}
		{messageFeed}
		{reviewAssignments}
		isHubAdmin={isHubOwner}
		canSubmitReview={(data as any).canSubmitReview === true}
		canViewSubmittedReviews={(data as any).canViewSubmittedReviews === true}
		canGeneratePdf={(data as any).canGeneratePdf === true}
		reviewerPreview={data.reviewerPreview === true}
	/>
{/key}
