<script lang="ts">
	import StatusBadge from '$lib/components/Admin/StatusBadge.svelte';
	import {
		formatAdminDate,
		formatAdminDateTime,
		formatAdminLoginDate,
		formatHandle,
		truncate
	} from '$lib/helpers/adminFormat';
	import type { PageData } from './$types';

	interface Props {
		data: PageData;
	}

	let { data }: Props = $props();
	let profile = $derived(data.profile);
</script>

<svelte:head>
	<title>{profile.name} | SciLedger Administration</title>
</svelte:head>

<div class="space-y-6">
	<div>
		<a
			href="/admin/users"
			class="text-sm font-medium text-primary-700 hover:text-primary-800 dark:text-primary-300 dark:hover:text-primary-200"
		>
			Back to users
		</a>
		<h2 class="mt-2 text-xl font-semibold text-slate-950 dark:text-surface-50">{profile.name}</h2>
		<p class="mt-1 text-sm text-slate-600 dark:text-surface-300">
			{profile.email}
			{#if profile.username}
				<span class="text-slate-400">·</span> {formatHandle(profile.username)}
			{/if}
		</p>
	</div>

	<div class="grid gap-6 lg:grid-cols-[1fr_320px]">
		<div class="space-y-6">
			<section
				class="rounded-xl border border-slate-200 bg-white p-6 shadow-sm dark:border-surface-700 dark:bg-surface-900"
			>
				<h3 class="text-base font-semibold text-slate-900 dark:text-surface-50">Roles</h3>

				<div class="mt-4 space-y-4">
					<div>
						<p
							class="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-surface-400"
						>
							Global
						</p>
						{#if profile.globalRoles.length === 0}
							<p class="mt-1 text-sm text-slate-600 dark:text-surface-300">No global roles.</p>
						{:else}
							<ul class="mt-2 space-y-2">
								{#each profile.globalRoles as role}
									<li class="flex flex-wrap items-center gap-2 text-sm">
										<span
											class="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-medium text-slate-800 dark:border-surface-700 dark:bg-surface-900 dark:text-surface-100"
										>
											{role.roleKey}
										</span>
										<span class="text-xs text-slate-500 dark:text-surface-400">
											granted {formatAdminDate(role.createdAt)}
											{#if role.grantedBy}
												by <span class="font-mono">{role.grantedBy}</span>
											{/if}
										</span>
									</li>
								{/each}
							</ul>
						{/if}
					</div>

					<div>
						<p
							class="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-surface-400"
						>
							Hub scoped
						</p>
						{#if profile.hubRoles.length === 0}
							<p class="mt-1 text-sm text-slate-600 dark:text-surface-300">No hub roles.</p>
						{:else}
							<ul class="mt-2 space-y-2">
								{#each profile.hubRoles as role}
									<li class="flex flex-wrap items-center gap-2 text-sm">
										<span
											class="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-medium text-slate-800 dark:border-surface-700 dark:bg-surface-900 dark:text-surface-100"
										>
											{role.roleKey}
										</span>
										<a
											href={`/hub/view/${role.hubId}`}
											class="text-sm text-primary-700 hover:text-primary-800 dark:text-primary-300 dark:hover:text-primary-200"
										>
											{role.hubTitle ?? role.hubId}
										</a>
									</li>
								{/each}
							</ul>
						{/if}
					</div>
				</div>
			</section>

			<section
				class="rounded-xl border border-slate-200 bg-white p-6 shadow-sm dark:border-surface-700 dark:bg-surface-900"
			>
				<h3 class="text-base font-semibold text-slate-900 dark:text-surface-50">
					Review assignments
				</h3>
				<p class="mt-1 text-sm text-slate-600 dark:text-surface-300">
					Ten most recent, operational fields only.
				</p>

				{#if profile.reviewAssignments.length === 0}
					<p class="mt-4 text-sm text-slate-600 dark:text-surface-300">
						This account has no review assignments.
					</p>
				{:else}
					<div class="mt-4 overflow-x-auto">
						<table class="w-full text-left text-sm">
							<thead class="border-b border-slate-200 dark:border-surface-700">
								<tr>
									<th
										class="py-2 pr-4 text-xs font-semibold uppercase text-slate-500 dark:text-surface-400"
										>Paper</th
									>
									<th
										class="py-2 pr-4 text-xs font-semibold uppercase text-slate-500 dark:text-surface-400"
										>Hub</th
									>
									<th
										class="py-2 pr-4 text-xs font-semibold uppercase text-slate-500 dark:text-surface-400"
										>Status</th
									>
									<th
										class="py-2 text-xs font-semibold uppercase text-slate-500 dark:text-surface-400"
										>Deadline</th
									>
								</tr>
							</thead>
							<tbody class="divide-y divide-slate-100 dark:divide-surface-800">
								{#each profile.reviewAssignments as assignment}
									<tr>
										<td class="py-2 pr-4 text-slate-700 dark:text-surface-200">
											{truncate(assignment.paperTitle ?? assignment.paperId, 48)}
										</td>
										<td class="py-2 pr-4 text-slate-600 dark:text-surface-300"
											>{assignment.hubTitle ?? '—'}</td
										>
										<td class="py-2 pr-4"><StatusBadge status={assignment.status} /></td>
										<td class="whitespace-nowrap py-2 text-slate-500 dark:text-surface-400">
											{formatAdminDate(assignment.deadline)}
										</td>
									</tr>
								{/each}
							</tbody>
						</table>
					</div>
				{/if}
			</section>

			<section
				class="rounded-xl border border-slate-200 bg-white p-6 shadow-sm dark:border-surface-700 dark:bg-surface-900"
			>
				<h3 class="text-base font-semibold text-slate-900 dark:text-surface-50">Recent activity</h3>

				{#if profile.recentActivity.length === 0}
					<p class="mt-4 text-sm text-slate-600 dark:text-surface-300">
						No activity recorded for this account.
					</p>
				{:else}
					<ul class="mt-4 divide-y divide-slate-100 dark:divide-surface-800">
						{#each profile.recentActivity as event}
							<li class="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
								<span class="font-mono text-xs text-slate-700 dark:text-surface-200"
									>{event.action}</span
								>
								<span class="text-xs text-slate-500 dark:text-surface-400"
									>{formatAdminDateTime(event.createdAt)}</span
								>
							</li>
						{/each}
					</ul>
				{/if}
			</section>
		</div>

		<aside class="space-y-4">
			<section
				class="rounded-xl border border-slate-200 bg-white p-6 shadow-sm dark:border-surface-700 dark:bg-surface-900"
			>
				<h3 class="text-base font-semibold text-slate-900 dark:text-surface-50">Account</h3>
				<dl class="mt-4 space-y-3 text-sm">
					<div>
						<dt
							class="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-surface-400"
						>
							User id
						</dt>
						<dd class="mt-0.5 break-all font-mono text-xs text-slate-700 dark:text-surface-200">
							{profile.id}
						</dd>
					</div>
					<div>
						<dt
							class="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-surface-400"
						>
							ORCID iD
						</dt>
						<dd class="mt-0.5 text-slate-700 dark:text-surface-200">{profile.orcid ?? '—'}</dd>
					</div>
					<div>
						<dt
							class="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-surface-400"
						>
							Institution
						</dt>
						<dd class="mt-0.5 text-slate-700 dark:text-surface-200">
							{profile.institution || '—'}
						</dd>
					</div>
					<div>
						<dt
							class="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-surface-400"
						>
							Position
						</dt>
						<dd class="mt-0.5 text-slate-700 dark:text-surface-200">{profile.position || '—'}</dd>
					</div>
					<div>
						<dt
							class="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-surface-400"
						>
							E-mail verified
						</dt>
						<dd class="mt-0.5 text-slate-700 dark:text-surface-200">
							{profile.emailVerified ? 'Yes' : 'No'}
						</dd>
					</div>
					<div>
						<dt
							class="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-surface-400"
						>
							Billing
						</dt>
						<dd class="mt-1"><StatusBadge status={profile.billingStatus} /></dd>
					</div>
					<div>
						<dt
							class="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-surface-400"
						>
							Papers
						</dt>
						<dd class="mt-0.5 text-slate-700 dark:text-surface-200">{profile.paperCount}</dd>
					</div>
					<div>
						<dt
							class="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-surface-400"
						>
							Created
						</dt>
						<dd class="mt-0.5 text-slate-700 dark:text-surface-200">
							{formatAdminDate(profile.createdAt)}
						</dd>
					</div>
					<div>
						<dt
							class="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-surface-400"
						>
							First recorded login
						</dt>
						<dd class="mt-0.5 text-slate-700 dark:text-surface-200">
							{formatAdminLoginDate(profile.firstLoginAt)}
						</dd>
					</div>
					<div>
						<dt
							class="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-surface-400"
						>
							Last login
						</dt>
						<dd class="mt-0.5 text-slate-700 dark:text-surface-200">
							{formatAdminLoginDate(profile.lastLoginAt)}
						</dd>
					</div>
				</dl>
				<p class="mt-4 text-xs text-slate-500 dark:text-surface-400">
					Login times use Brasília time (America/Sao_Paulo). The first recorded login is the
					earliest available record; older accounts may have incomplete login history.
				</p>
			</section>

			<section
				class="rounded-xl border border-blue-200 bg-blue-50 p-5 dark:border-blue-800 dark:bg-blue-950/40"
			>
				<p class="text-sm leading-6 text-blue-900 dark:text-blue-100">
					This view is read-only. Role changes stay in the hub RBAC screens, and super administrator
					access is granted only by the platform bootstrap script.
				</p>
			</section>
		</aside>
	</div>
</div>
