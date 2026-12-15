<script lang="ts">
	import Icon from '@iconify/svelte';
	import SafeHtml from '$lib/components/SafeHtml/SafeHtml.svelte';
	import type { Notification } from '$lib/types/Notification';
	import {
		TONE_CHIP_CLASSES,
		formatNotificationType,
		formatRelativeTime,
		getNotificationMeta
	} from './notificationDisplay';

	interface Props {
		notification: Notification;
		/** Where the notification leads; the item is not a link when null. */
		href?: string | null;
		/** `compact` for the navbar popover, `full` for the notifications page. */
		variant?: 'compact' | 'full';
		highlighted?: boolean;
		elementId?: string;
		onOpen?: (notification: Notification) => void;
		onMarkRead?: (notification: Notification) => void;
		onDelete?: (notification: Notification) => void;
	}

	let {
		notification,
		href = null,
		variant = 'compact',
		highlighted = false,
		elementId,
		onOpen,
		onMarkRead,
		onDelete
	}: Props = $props();

	const meta = $derived(getNotificationMeta(notification.type));
	const compact = $derived(variant === 'compact');
	const unread = $derived(!notification.isRead);
	const createdAt = $derived(new Date(notification.createdAt));
</script>

<article
	id={elementId}
	class="group relative flex gap-3 rounded-xl transition-colors {compact
		? 'px-3 py-3'
		: 'px-4 py-4'} {unread
		? 'bg-primary-50/70 dark:bg-primary-500/[0.08]'
		: ''} hover:bg-surface-100/80 dark:hover:bg-surface-800/70 {highlighted
		? 'ring-2 ring-primary-500/70'
		: ''}"
>
	<div
		class="flex shrink-0 items-center justify-center rounded-xl {compact
			? 'size-9'
			: 'size-10'} {TONE_CHIP_CLASSES[meta.tone]}"
		aria-hidden="true"
	>
		<Icon icon={meta.icon} class={compact ? 'size-[18px]' : 'size-5'} />
	</div>

	<div class="min-w-0 flex-1">
		{#if href}
			<a
				{href}
				class="block rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/40"
				onclick={() => onOpen?.(notification)}
			>
				{@render body()}
			</a>
		{:else}
			{@render body()}
		{/if}

		<div
			class="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-surface-500 dark:text-surface-300"
		>
			<time datetime={createdAt.toISOString()} title={createdAt.toLocaleString('en-US')}>
				{formatRelativeTime(createdAt)}
			</time>
			<span aria-hidden="true">·</span>
			<span>{formatNotificationType(notification.type)}</span>
			{#if notification.priority === 'urgent'}
				<span
					class="rounded-full bg-error-50 px-2 py-0.5 font-medium text-error-700 dark:bg-error-500/15 dark:text-error-300"
				>
					Urgent
				</span>
			{:else if notification.priority === 'high'}
				<span
					class="rounded-full bg-warning-50 px-2 py-0.5 font-medium text-warning-950 dark:bg-warning-500/15 dark:text-warning-300"
				>
					High priority
				</span>
			{/if}
			{#if !compact && href}
				<a
					{href}
					class="ml-auto inline-flex items-center gap-1 font-medium text-primary-700 hover:text-primary-800 dark:text-primary-300 dark:hover:text-primary-200"
					onclick={() => onOpen?.(notification)}
				>
					View details
					<Icon icon="mdi:arrow-right" class="size-3.5" />
				</a>
			{/if}
		</div>
	</div>

	{#if (unread && onMarkRead) || onDelete}
		<div
			class="flex shrink-0 items-start gap-0.5 sm:opacity-0 sm:transition-opacity sm:group-hover:opacity-100 sm:group-focus-within:opacity-100"
		>
			{#if unread && onMarkRead}
				<button
					type="button"
					class="flex size-8 items-center justify-center rounded-lg text-surface-500 transition-colors hover:bg-surface-200 hover:text-primary-600 dark:text-surface-400 dark:hover:bg-surface-700 dark:hover:text-primary-300"
					title="Mark as read"
					aria-label="Mark as read"
					onclick={() => onMarkRead(notification)}
				>
					<Icon icon="mdi:check" class="size-4" />
				</button>
			{/if}
			{#if onDelete}
				<button
					type="button"
					class="flex size-8 items-center justify-center rounded-lg text-surface-500 transition-colors hover:bg-surface-200 hover:text-error-600 dark:text-surface-400 dark:hover:bg-surface-700 dark:hover:text-error-300"
					title="Delete notification"
					aria-label="Delete notification"
					onclick={() => onDelete(notification)}
				>
					<Icon icon="mdi:trash-can-outline" class="size-4" />
				</button>
			{/if}
		</div>
	{/if}
</article>

{#snippet body()}
	<div class="flex items-start gap-2">
		<h3
			class="min-w-0 flex-1 text-sm leading-5 text-surface-900 dark:text-surface-50 {unread
				? 'font-semibold'
				: 'font-medium'} {compact ? 'line-clamp-1' : ''}"
		>
			{notification.title}
		</h3>
		{#if unread}
			<span class="mt-1.5 size-2 shrink-0 rounded-full bg-primary-500" aria-label="Unread"></span>
		{/if}
	</div>
	<p
		class="mt-0.5 text-sm leading-5 text-surface-600 dark:text-surface-300 {compact
			? 'line-clamp-2'
			: ''}"
	>
		<SafeHtml html={notification.content} mode="inline" />
	</p>
{/snippet}
