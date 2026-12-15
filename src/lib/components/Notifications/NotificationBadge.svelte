<script lang="ts">
	import { onMount } from 'svelte';
	import Icon from '@iconify/svelte';

	let { unreadCount = 0 } = $props();
	let count = $state(unreadCount);

	// Update count when props change
	$effect(() => {
		count = unreadCount;
	});

	async function loadUnreadCount() {
		try {
			const response = await fetch('/api/notifications/unread-count');
			if (response.ok) {
				const data = await response.json();
				count = data.count || 0;
			}
		} catch (error) {
			console.error('Error loading unread count:', error);
		}
	}

	onMount(loadUnreadCount);
</script>

<div
	class="relative flex size-9 items-center justify-center rounded-full transition-colors hover:bg-surface-500/15"
>
	<Icon icon="mdi:bell-outline" class="size-6" aria-hidden="true" />
	<span class="sr-only">
		Notifications{count > 0 ? ` (${count} unread)` : ''}
	</span>
	{#if count > 0}
		<span
			class="absolute -top-0.5 -right-0.5 flex h-[1.125rem] min-w-[1.125rem] items-center justify-center rounded-full bg-error-500 px-1 text-[0.6875rem] font-semibold leading-none text-white"
			aria-hidden="true"
		>
			{count > 99 ? '99+' : count}
		</span>
	{/if}
</div>
