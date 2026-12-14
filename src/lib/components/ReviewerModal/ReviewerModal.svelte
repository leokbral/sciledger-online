<script lang="ts">
	import { Modal } from '@skeletonlabs/skeleton-svelte';
	import Icon from '@iconify/svelte';
	import { toaster } from '$lib/toaster-svelte';
	import { page } from '$app/stores';
	import { filterUsersBySearch } from '$lib/utils/userSearch';

	import type { User } from '$lib/types/User';

	export let paperId: string;
	/** Reviewers the current user may invite, loaded with the page. */
	export let users: User[] = [];
	export let assignedReviewers: string[] = [];
	export let onReviewerChange: (newReviewers: string[]) => void;

	let openModal = false;
	let searchTerm = '';
	let selectedUsers: User[] = [];

	function userId(user: User): string {
		return String(user._id || user.id);
	}

	$: currentUserId = String($page.data.user?.id || $page.data.user?._id || '');
	$: selectedIds = selectedUsers.map(userId);
	$: availableUsers = users.filter((user) => {
		const id = userId(user);
		return id !== currentUserId && !assignedReviewers.includes(id);
	});
	// Filters on every keystroke, like the author picker.
	$: visibleResults = filterUsersBySearch(availableUsers, searchTerm);

	function toggleSelection(user: User) {
		const id = userId(user);
		selectedUsers = selectedIds.includes(id)
			? selectedUsers.filter((selected) => userId(selected) !== id)
			: [...selectedUsers, user];
	}

	async function assignReviewers() {
		try {
			const uniqueSelection = [...new Set(selectedIds)].filter(Boolean);

			const response = await fetch('/api/review/assign', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					paperId,
					reviewerIds: uniqueSelection,
					peerReviewType: 'selected'
				})
			});

			const result = await response.json();

			if (!response.ok || !result.success) {
				throw new Error(result.message || result.error || 'Error assigning reviewers');
			}

			toaster.success({
				title: 'Reviewers Assigned',
				description: 'The reviewers have been successfully added to the paper.'
			});

			onReviewerChange([...new Set([...assignedReviewers, ...uniqueSelection])]);
			selectedUsers = [];
			openModal = false;
		} catch (err) {
			console.error(err);
			toaster.error({
				title: 'Error Assigning Reviewers',
				description: err instanceof Error ? err.message : 'Failed to add reviewers.'
			});
		}
	}
</script>

<Modal
	open={openModal}
	onOpenChange={(e) => (openModal = e.open)}
	triggerBase="btn preset-filled"
	contentBase="card bg-white dark:bg-surface-800 p-6 space-y-6 shadow-2xl rounded-lg max-w-2xl w-full sm:w-[90vw]"
>
	{#snippet trigger()}
		<div class="flex items-center gap-2">
			<Icon icon="mdi:account-multiple-plus" />
			Manage Article Reviewers
		</div>
	{/snippet}

	{#snippet content()}
		<h2 class="text-xl font-semibold mb-4">Select Reviewers</h2>

		<!-- Search as you type -->
		<div class="mb-3">
			<input
				type="search"
				class="w-full p-3 border rounded-lg"
				placeholder="Search by name, username, email or institution..."
				aria-label="Search reviewers"
				bind:value={searchTerm}
			/>
		</div>

		<!-- Selected reviewers stay visible while searching for others -->
		{#if selectedUsers.length > 0}
			<div class="flex flex-wrap gap-2" aria-label="Selected reviewers">
				{#each selectedUsers as user (userId(user))}
					<button
						type="button"
						class="chip preset-tonal-primary"
						on:click={() => toggleSelection(user)}
						title="Remove from selection"
					>
						{user.firstName}
						{user.lastName}
						<Icon icon="mdi:close" class="ml-1" />
					</button>
				{/each}
			</div>
		{/if}

		<!-- Results -->
		{#if visibleResults.length > 0}
			<div class="max-h-64 overflow-y-auto space-y-2" aria-live="polite">
				{#each visibleResults as user (userId(user))}
					<label
						class="flex items-center justify-between bg-gray-50 p-3 rounded hover:bg-gray-100 dark:bg-surface-700 dark:hover:bg-surface-600"
					>
						<div>
							<p class="font-medium">{user.firstName} {user.lastName}</p>
							<p class="text-sm text-gray-500 dark:text-surface-400">
								{user.email}{user.institution ? ` · ${user.institution}` : ''}
							</p>
						</div>
						<input
							type="checkbox"
							checked={selectedIds.includes(userId(user))}
							on:change={() => toggleSelection(user)}
						/>
					</label>
				{/each}
			</div>
		{:else}
			<p class="text-gray-500 text-center dark:text-surface-400">
				{searchTerm.trim() ? 'No reviewers match your search' : 'No reviewers available'}
			</p>
		{/if}

		<!-- Assign button -->
		<div class="flex justify-end mt-4">
			<button
				class="btn preset-filled"
				on:click={assignReviewers}
				disabled={selectedUsers.length === 0}
			>
				<Icon icon="mdi:check" class="mr-2" />
				Assign Reviewers{selectedUsers.length > 0 ? ` (${selectedUsers.length})` : ''}
			</button>
		</div>
	{/snippet}
</Modal>
