<script lang="ts">
	import Icon from '@iconify/svelte';
	import { toaster } from '$lib/toaster-svelte';
	import type { Notification } from '$lib/types/Notification';
	import NotificationItem from './NotificationItem.svelte';
	import { getNotificationHref, sortNewestFirst } from './notificationDisplay';
	import {
		deleteNotification,
		markAllNotificationsAsRead,
		markNotificationAsRead
	} from './notificationActions';

	interface Props {
		notifications?: Notification[];
		/** Server-side unread total; the loaded list may be shorter than this. */
		unreadCount?: number;
		loading?: boolean;
		onChange?: () => void;
	}

	let { notifications = [], unreadCount, loading = false, onChange }: Props = $props();

	let items = $state<Notification[]>([]);
	let filter = $state<'all' | 'unread'>('all');
	let markingAll = $state(false);

	$effect(() => {
		items = sortNewestFirst(notifications);
	});

	const unreadTotal = $derived(unreadCount ?? items.filter((n) => !n.isRead).length);
	const visible = $derived(filter === 'unread' ? items.filter((n) => !n.isRead) : items);

	function setRead(id: string) {
		items = items.map((n) => (n._id === id ? { ...n, isRead: true } : n));
	}

	async function handleMarkRead(notification: Notification) {
		if (await markNotificationAsRead(notification._id)) {
			setRead(notification._id);
			onChange?.();
		}
	}

	function handleOpen(notification: Notification) {
		if (!notification.isRead) void markNotificationAsRead(notification._id);
	}

	async function handleDelete(notification: Notification) {
		if (await deleteNotification(notification._id)) {
			items = items.filter((n) => n._id !== notification._id);
			onChange?.();
		} else {
			toaster.error({ title: 'Error', description: 'Failed to delete notification' });
		}
	}

	async function handleMarkAll() {
		markingAll = true;
		if (await markAllNotificationsAsRead()) {
			items = items.map((n) => ({ ...n, isRead: true }));
			onChange?.();
		} else {
			toaster.error({ title: 'Error', description: 'Failed to mark all notifications as read' });
		}
		markingAll = false;
	}
</script>

<section class="flex max-h-[min(72vh,38rem)] flex-col" aria-label="Notifications">
	<header class="flex items-center justify-between gap-3 px-4 pt-4 pb-3">
		<div class="flex items-center gap-2">
			<h2 class="text-base font-semibold text-surface-900 dark:text-surface-50">Notifications</h2>
			{#if unreadTotal > 0}
				<span
					class="rounded-full bg-primary-700 px-2 py-0.5 text-xs font-semibold leading-4 text-white"
				>
					{unreadTotal > 99 ? '99+' : unreadTotal}
				</span>
			{/if}
		</div>
		<button
			type="button"
			class="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-primary-700 transition-colors hover:bg-primary-50 disabled:pointer-events-none disabled:opacity-40 dark:text-primary-300 dark:hover:bg-primary-500/10"
			disabled={markingAll || unreadTotal === 0}
			onclick={handleMarkAll}
		>
			<Icon icon="mdi:check-all" class="size-4" />
			Mark all as read
		</button>
	</header>

	<div class="px-4 pb-3">
		<div
			class="inline-flex rounded-lg bg-surface-100 p-0.5 text-xs font-medium dark:bg-surface-800"
			role="tablist"
			aria-label="Filter notifications"
		>
			{#each [{ value: 'all', label: 'All' }, { value: 'unread', label: 'Unread' }] as tab (tab.value)}
				<button
					type="button"
					role="tab"
					aria-selected={filter === tab.value}
					class="rounded-md px-3 py-1.5 transition-colors {filter === tab.value
						? 'bg-white text-surface-900 shadow-sm dark:bg-surface-700 dark:text-surface-50'
						: 'text-surface-600 hover:text-surface-900 dark:text-surface-300 dark:hover:text-surface-50'}"
					onclick={() => (filter = tab.value as 'all' | 'unread')}
				>
					{tab.label}
				</button>
			{/each}
		</div>
	</div>

	<div
		class="min-h-0 flex-1 overflow-y-auto border-t border-surface-200 px-2 py-2 dark:border-surface-700"
	>
		{#if loading && items.length === 0}
			<div class="space-y-2 p-2" aria-busy="true" aria-label="Loading notifications">
				{#each [1, 2, 3] as row (row)}
					<div class="flex animate-pulse gap-3">
						<div class="size-9 rounded-xl bg-surface-200 dark:bg-surface-700"></div>
						<div class="flex-1 space-y-2 py-1">
							<div class="h-3 w-2/3 rounded bg-surface-200 dark:bg-surface-700"></div>
							<div class="h-3 w-full rounded bg-surface-200 dark:bg-surface-700"></div>
						</div>
					</div>
				{/each}
			</div>
		{:else if visible.length === 0}
			<div class="flex flex-col items-center px-6 py-10 text-center">
				<div
					class="mb-3 flex size-11 items-center justify-center rounded-full bg-surface-100 text-surface-500 dark:bg-surface-800 dark:text-surface-400"
				>
					<Icon icon="mdi:bell-check-outline" class="size-6" />
				</div>
				<p class="text-sm font-medium text-surface-900 dark:text-surface-50">
					You're all caught up
				</p>
				<p class="mt-1 text-xs text-surface-500 dark:text-surface-300">
					{filter === 'unread' ? 'No unread notifications.' : 'No notifications yet.'}
				</p>
			</div>
		{:else}
			<ul class="space-y-1">
				{#each visible as notification (notification._id)}
					<li>
						<NotificationItem
							{notification}
							href={getNotificationHref(notification)}
							onOpen={handleOpen}
							onMarkRead={handleMarkRead}
							onDelete={handleDelete}
						/>
					</li>
				{/each}
			</ul>
		{/if}
	</div>

	<footer class="border-t border-surface-200 dark:border-surface-700">
		<a
			href="/notifications"
			class="flex items-center justify-center gap-1 px-4 py-3 text-sm font-medium text-primary-700 transition-colors hover:bg-surface-50 dark:text-primary-300 dark:hover:bg-surface-800"
		>
			View all notifications
			<Icon icon="mdi:arrow-right" class="size-4" />
		</a>
	</footer>
</section>
