<script lang="ts">
	import AdminFilters from '$lib/components/Admin/AdminFilters.svelte';
	import AdminTable from '$lib/components/Admin/AdminTable.svelte';
	import { formatAdminDateTime, truncate } from '$lib/helpers/adminFormat';
	import type { PageData } from './$types';

	interface Props {
		data: PageData;
	}

	let { data }: Props = $props();

	const columns = ['Action', 'Actor', 'Resource', 'Result', 'When'] as const;

	const scopes = [
		{ value: 'all', label: 'All activity', href: '/admin/activity' },
		{ value: 'sign-ins', label: 'Sign-ins', href: '/admin/activity?scope=sign-ins' },
		{ value: 'admin', label: 'Admin access', href: '/admin/activity?scope=admin' }
	] as const;

	const descriptions: Record<string, string> = {
		all: 'Every activity event on the platform: sign-ins, editorial and payment events, and administrative access.',
		'sign-ins': 'Who signed in and when, with the method used (password, ORCID or e-mail link).',
		admin:
			'Administrative access only. Each row records the acting administrator, the action and the resource.'
	};
</script>

<svelte:head>
	<title>Activity | SciLedger Administration</title>
</svelte:head>

<section class="space-y-4">
	<div class="flex flex-wrap items-start justify-between gap-3">
		<div>
			<h2 class="text-lg font-semibold text-slate-900 dark:text-surface-50">Activity and audit</h2>
			<p class="mt-1 text-sm text-slate-600 dark:text-surface-300">
				{descriptions[data.scope]}
			</p>
		</div>

		<div class="flex flex-wrap gap-2">
			{#each scopes as scope (scope.value)}
				<a
					href={scope.href}
					aria-current={data.scope === scope.value ? 'page' : undefined}
					class="rounded-lg border px-3 py-2 text-sm font-medium transition {data.scope ===
					scope.value
						? 'border-primary-500 bg-primary-500 text-white'
						: 'border-slate-200 bg-white text-slate-700 hover:border-primary-400 dark:border-surface-700 dark:bg-surface-900 dark:text-surface-200'}"
				>
					{scope.label}
				</a>
			{/each}
		</div>
	</div>

	<AdminFilters search={data.activity.search} placeholder="Action, resource type or resource id" />

	<AdminTable
		{columns}
		items={data.activity.items}
		page={data.activity.page}
		pageCount={data.activity.pageCount}
		total={data.activity.total}
		pageSize={data.activity.pageSize}
		emptyTitle="No events recorded"
		emptyMessage="No activity event matches these filters."
	>
		{#snippet row(event)}
			<td class="px-4 py-3 font-mono text-xs text-slate-700 dark:text-surface-200"
				>{event.action}</td
			>
			<td class="px-4 py-3">
				{#if event.actorId}
					<a
						href={`/admin/users/${event.actorId}`}
						class="text-primary-700 hover:text-primary-800 dark:text-primary-300 dark:hover:text-primary-200"
					>
						{event.actor ?? event.actorId}
					</a>
				{:else}
					<span class="text-xs text-slate-500 dark:text-surface-400">System</span>
				{/if}
			</td>
			<td class="px-4 py-3 text-slate-600 dark:text-surface-300">
				{event.resourceType}
				<span class="text-slate-400">·</span>
				<span class="break-all font-mono text-xs">{truncate(event.resourceId, 28)}</span>
			</td>
			<td class="px-4 py-3 text-xs text-slate-600 dark:text-surface-300">{event.result ?? '—'}</td>
			<td class="whitespace-nowrap px-4 py-3 text-slate-500 dark:text-surface-400">
				{formatAdminDateTime(event.createdAt)}
			</td>
		{/snippet}
	</AdminTable>
</section>
