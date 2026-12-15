<script lang="ts">
	import Icon from '@iconify/svelte';
	import { onMount, tick } from 'svelte';
	import { page } from '$app/state';
	import { toaster } from '$lib/toaster-svelte';
	import type { Notification } from '$lib/types/Notification';
	import NotificationItem from '$lib/components/Notifications/NotificationItem.svelte';
	import PendingInvitations from '$lib/components/Notifications/PendingInvitations.svelte';
	import {
		formatNotificationType,
		getNotificationHref,
		groupNotificationsByDay,
		sortNewestFirst
	} from '$lib/components/Notifications/notificationDisplay';
	import {
		deleteNotification,
		markAllNotificationsAsRead,
		markNotificationAsRead
	} from '$lib/components/Notifications/notificationActions';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	let notifications = $state<Notification[]>([]);
	let statusFilter = $state<'all' | 'unread'>('all');
	let typeFilter = $state('all');
	let markingAll = $state(false);

	// `highlight` comes from links to a paper's notification (e.g. from emails).
	const highlight = $derived(page.url.searchParams.get('highlight') ?? '');

	$effect(() => {
		notifications = sortNewestFirst(data.notifications);
	});

	const unreadCount = $derived(notifications.filter((n) => !n.isRead).length);
	const types = $derived([...new Set(notifications.map((n) => n.type))].sort());
	const filtered = $derived(
		notifications.filter(
			(n) =>
				(statusFilter === 'all' || !n.isRead) && (typeFilter === 'all' || n.type === typeFilter)
		)
	);
	const groups = $derived(groupNotificationsByDay(filtered));

	async function reloadNotifications() {
		try {
			const response = await fetch('/api/notifications?limit=500');
			if (response.ok) {
				const result = await response.json();
				notifications = sortNewestFirst(result.notifications || []);
			}
		} catch (error) {
			console.error('Error reloading notifications:', error);
		}
	}

	onMount(() => {
		if (highlight) {
			tick().then(() =>
				document
					.getElementById(`notification-${highlight}`)
					?.scrollIntoView({ behavior: 'smooth', block: 'center' })
			);
		}
		const interval = setInterval(reloadNotifications, 30_000);
		return () => clearInterval(interval);
	});

	function setRead(id: string) {
		notifications = notifications.map((n) => (n._id === id ? { ...n, isRead: true } : n));
	}

	async function handleMarkRead(notification: Notification) {
		if (await markNotificationAsRead(notification._id)) setRead(notification._id);
	}

	function handleOpen(notification: Notification) {
		if (!notification.isRead) void markNotificationAsRead(notification._id);
	}

	async function handleDelete(notification: Notification) {
		if (await deleteNotification(notification._id)) {
			notifications = notifications.filter((n) => n._id !== notification._id);
		} else {
			toaster.error({ title: 'Error', description: 'Failed to delete notification' });
		}
	}

	async function handleMarkAll() {
		markingAll = true;
		if (await markAllNotificationsAsRead()) {
			notifications = notifications.map((n) => ({ ...n, isRead: true }));
		} else {
			toaster.error({ title: 'Error', description: 'Failed to mark all notifications as read' });
		}
		markingAll = false;
	}
</script>

<svelte:head>
	<title>Notifications - SciLedger</title>
</svelte:head>

<div class="mx-auto w-full max-w-3xl px-4 py-8 sm:py-10">
	<header class="mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
		<div>
			<h1
				class="text-2xl font-semibold tracking-tight text-surface-900 sm:text-3xl dark:text-surface-50"
			>
				Notifications
			</h1>
			<p class="mt-1 text-sm text-surface-600 dark:text-surface-300">
				Updates on your submissions, reviews and Hubs.
			</p>
		</div>
		<button
			type="button"
			class="btn btn-sm self-start border border-surface-300 text-surface-700 hover:bg-surface-100 disabled:opacity-50 sm:self-auto dark:border-surface-600 dark:text-surface-200 dark:hover:bg-surface-800"
			disabled={markingAll || unreadCount === 0}
			onclick={handleMarkAll}
		>
			<Icon icon="mdi:check-all" class="size-4" />
			Mark all as read
		</button>
	</header>

	<PendingInvitations
		hubInvitations={data.hubInvitations}
		paperReviewInvitations={data.paperReviewInvitations}
		payoutAccountReady={data.payoutAccountReady}
	/>

	<section
		class="overflow-hidden rounded-2xl border border-surface-200 bg-white dark:border-surface-700 dark:bg-surface-900"
		aria-label="Notification list"
	>
		<div
			class="flex flex-wrap items-center justify-between gap-3 border-b border-surface-200 px-4 py-3 dark:border-surface-700"
		>
			<div
				class="inline-flex rounded-lg bg-surface-100 p-0.5 text-sm font-medium dark:bg-surface-800"
				role="tablist"
				aria-label="Filter by status"
			>
				{#each [{ value: 'all', label: 'All' }, { value: 'unread', label: `Unread (${unreadCount})` }] as tab (tab.value)}
					<button
						type="button"
						role="tab"
						aria-selected={statusFilter === tab.value}
						class="rounded-md px-3 py-1.5 transition-colors {statusFilter === tab.value
							? 'bg-white text-surface-900 shadow-sm dark:bg-surface-700 dark:text-surface-50'
							: 'text-surface-600 hover:text-surface-900 dark:text-surface-300 dark:hover:text-surface-50'}"
						onclick={() => (statusFilter = tab.value as 'all' | 'unread')}
					>
						{tab.label}
					</button>
				{/each}
			</div>

			{#if types.length > 1}
				<label class="flex items-center gap-2 text-sm text-surface-600 dark:text-surface-300">
					<span class="sr-only sm:not-sr-only">Type</span>
					<select
						class="select h-9 w-auto rounded-lg border border-surface-300 bg-white py-0 pr-8 pl-3 text-sm text-surface-900 dark:border-surface-600 dark:bg-surface-800 dark:text-surface-100"
						bind:value={typeFilter}
					>
						<option value="all">All types</option>
						{#each types as type (type)}
							<option value={type}>{formatNotificationType(type)}</option>
						{/each}
					</select>
				</label>
			{/if}
		</div>

		{#if groups.length === 0}
			<div class="flex flex-col items-center px-6 py-16 text-center">
				<div
					class="mb-4 flex size-12 items-center justify-center rounded-full bg-surface-100 text-surface-500 dark:bg-surface-800 dark:text-surface-400"
				>
					<Icon icon="mdi:bell-check-outline" class="size-6" />
				</div>
				<p class="text-base font-medium text-surface-900 dark:text-surface-50">
					You're all caught up
				</p>
				<p class="mt-1 text-sm text-surface-500 dark:text-surface-300">
					{statusFilter === 'unread' || typeFilter !== 'all'
						? 'No notifications match these filters.'
						: 'New activity on your papers, reviews and Hubs will appear here.'}
				</p>
			</div>
		{:else}
			{#each groups as group (group.label)}
				<div class="px-2 pt-3 pb-2">
					<h2
						class="px-2 pb-1 text-xs font-semibold tracking-wide text-surface-500 uppercase dark:text-surface-300"
					>
						{group.label}
					</h2>
					<ul class="space-y-1">
						{#each group.items as notification (notification._id)}
							<li>
								<NotificationItem
									{notification}
									variant="full"
									href={getNotificationHref(notification)}
									elementId="notification-{notification.relatedPaperId || notification._id}"
									highlighted={!!highlight &&
										(highlight === notification.relatedPaperId || highlight === notification._id)}
									onOpen={handleOpen}
									onMarkRead={handleMarkRead}
									onDelete={handleDelete}
								/>
							</li>
						{/each}
					</ul>
				</div>
			{/each}
		{/if}
	</section>
</div>
