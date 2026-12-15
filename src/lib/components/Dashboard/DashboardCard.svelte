<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { DashboardTone } from './types';

	interface Props {
		label?: string;
		title?: string;
		description?: string;
		tone?: DashboardTone;
		placeholder?: boolean;
		compact?: boolean;
		class?: string;
		children?: Snippet;
		footer?: Snippet;
	}

	let {
		label,
		title,
		description,
		compact = false,
		class: className = '',
		children,
		footer
	}: Props = $props();
</script>

<article
	class="flex h-full min-h-28 flex-col justify-between rounded-lg border border-surface-200/70 bg-surface-50/60 transition duration-150 hover:border-surface-300 hover:bg-white {compact
		? 'p-4 sm:p-5'
		: 'p-6'} {className} dark:border-surface-700/70 dark:bg-surface-900/60 dark:hover:border-surface-600 dark:hover:bg-surface-900"
>
	{#if label}
		<p
			class="max-w-36 text-[11px] font-medium uppercase leading-4 tracking-wide text-surface-500 dark:text-surface-400"
		>
			{label}
		</p>
	{/if}
	{#if title}
		<p
			class="mt-4 text-3xl font-semibold leading-none tracking-tight text-surface-950 dark:text-surface-50"
		>
			{title}
		</p>
	{/if}
	{#if description}
		<p class="mt-2 text-sm leading-relaxed text-surface-500 dark:text-surface-400">{description}</p>
	{/if}
	{#if children}
		<div class="mt-4">{@render children()}</div>
	{/if}
	{#if footer}
		<div class="mt-auto pt-4">{@render footer()}</div>
	{/if}
</article>
