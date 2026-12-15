<script lang="ts">
	import ReviewDashboard from '$lib/ReviewDashboard.svelte';
	import type { ReviewerActivity } from '$lib/utils/reviewStats';
	import MyPapers from '$lib/MyPapers.svelte';
	import { Tabs } from '@skeletonlabs/skeleton-svelte';
	import Icon from '@iconify/svelte';

	let tabSet = $state('tab0');

	interface Props {
		data: any;
		requested?: import('svelte').Snippet;
	}

	let { data, requested }: Props = $props();
	//export let tabs;
	//export let papers;
	let tabs = data.tabs;
	let papers = data.papersData;
	let reviewerActivity: ReviewerActivity | undefined = data.reviewerActivity;
	let user = data.user;
	let reviewAssignments = data.reviewAssignments;
</script>

<div class="container page p-4 m-auto">
	<div>
		<ReviewDashboard {user} {reviewerActivity}></ReviewDashboard>
	</div>
	<div class="text-xl font-bold mb-6">Your Activities</div>

	<Tabs value={tabSet} onValueChange={(e) => (tabSet = e.value)}>
		{#snippet list()}
			<!-- Scrolls horizontally on narrow screens instead of widening the page. Each tab is
			     shifted 1px down so the active underline covers the list border: pb-px keeps that
			     pixel inside the box (no vertical scrollbar) and -mb-px gives the space back. -->
			<div
				class="-mb-px flex w-full min-w-0 overflow-x-auto overflow-y-hidden pb-px sm:justify-center"
			>
				{#each tabs as tab, value}
					<Tabs.Control value="tab{value}">
						<div class="flex justify-center">
							<Icon icon={tab.icon} style="font-size: 2rem;" />
						</div>
						<span class="whitespace-nowrap">{tab.name}</span>
					</Tabs.Control>
				{/each}
			</div>
		{/snippet}
		<!-- Tab Panels --->
		{#snippet content()}
			<!-- <div class="grid gap-3 md:grid-cols-[1fr_auto_1fr]"> -->
			<!-- minmax(0,1fr) keeps the track from growing to the content's min-width on mobile -->
			<div class="grid w-full grid-cols-[minmax(0,1fr)] gap-3">
				{#each papers as papersData, i}
					{#if tabSet === 'tab' + i.toString()}
						<div class="card page p-4 m-auto min-w-0 max-w-full">
							{#if tabs[i].name === 'Papers Pool'}
								{@render requested?.()}
							{:else}
								<div class="text-surface-900 dark:text-surface-50">
									<MyPapers rota={tabs[i].rota} {papersData} currentUser={user} {reviewAssignments}
									></MyPapers>
								</div>
							{/if}
						</div>
					{/if}
				{/each}
			</div>
		{/snippet}
	</Tabs>
</div>
