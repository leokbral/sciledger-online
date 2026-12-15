<script lang="ts">
	import { Navigation } from '@skeletonlabs/skeleton-svelte';
	import Icon from '@iconify/svelte';
	import { afterNavigate } from '$app/navigation';

	interface Props {
		pathname: string;
		isSuperAdmin?: boolean;
		canManageRbac?: boolean;
	}

	let { pathname, isSuperAdmin = false, canManageRbac = false }: Props = $props();

	interface NavItem {
		label: string;
		href: string;
		icon: string;
		isActive: (path: string) => boolean;
	}

	const items = $derived<NavItem[]>(
		[
			{
				label: 'Publish',
				href: '/publish',
				icon: 'mdi:file-document-edit-outline',
				isActive: (p: string) => p === '/publish'
			},
			{
				label: 'Review',
				href: '/review',
				icon: 'mdi:clipboard-text-outline',
				isActive: (p: string) => p === '/review'
			},
			{
				label: 'Hub',
				href: '/hub',
				icon: 'mdi:hub-outline',
				isActive: (p: string) => p === '/hub'
			},
			isSuperAdmin && {
				label: 'Admin',
				href: '/admin',
				icon: 'mdi:shield-account-outline',
				isActive: (p: string) => p.startsWith('/admin') && !p.startsWith('/admin/rbac')
			},
			canManageRbac && {
				label: 'RBAC',
				href: '/admin/rbac',
				icon: 'mdi:account-key-outline',
				isActive: (p: string) => p.startsWith('/admin/rbac')
			},
			{
				label: 'Help',
				href: '/help',
				icon: 'mdi:help-circle-outline',
				isActive: (p: string) => p.startsWith('/help')
			},
			{
				label: 'Policies',
				href: '/policies',
				icon: 'mdi:scale-balance',
				isActive: (p: string) => p.startsWith('/policies')
			}
		].filter((item): item is NavItem => Boolean(item))
	);

	let menuOpen = $state(false);
	const menuId = 'main-nav-mobile-menu';

	afterNavigate(() => {
		menuOpen = false;
	});

	function handleKeydown(event: KeyboardEvent) {
		if (menuOpen && event.key === 'Escape') menuOpen = false;
	}
</script>

<svelte:window onkeydown={handleKeydown} />

<!-- Desktop and tablet: inline tabs -->
<div class="hidden md:block">
	<Navigation.Bar height="h-10" background="">
		{#each items as item (item.href)}
			<Navigation.Tile
				label={item.label}
				href={item.href}
				selected={item.isActive(pathname)}
				active="bg-transparent border-b-2 border-primary-500 rounded-none"
				width="w-16 lg:w-24"
			></Navigation.Tile>
		{/each}
	</Navigation.Bar>
</div>

<!-- Mobile: menu button and dropdown panel -->
<div class="md:hidden">
	<button
		type="button"
		class="btn-icon hover:preset-tonal"
		aria-label={menuOpen ? 'Close menu' : 'Open menu'}
		aria-expanded={menuOpen}
		aria-controls={menuId}
		onclick={() => (menuOpen = !menuOpen)}
	>
		<Icon icon={menuOpen ? 'mdi:close' : 'mdi:menu'} class="size-6" />
	</button>

	{#if menuOpen}
		<button
			type="button"
			class="fixed inset-0 z-40 cursor-default bg-surface-950/30"
			aria-label="Close menu"
			tabindex="-1"
			onclick={() => (menuOpen = false)}
		></button>
		<nav
			id={menuId}
			aria-label="Main"
			class="fixed inset-x-3 top-16 z-50 rounded-2xl border border-surface-200 bg-white p-2 shadow-xl dark:border-surface-700 dark:bg-surface-900"
		>
			<ul class="space-y-1">
				{#each items as item (item.href)}
					{@const active = item.isActive(pathname)}
					<li>
						<a
							href={item.href}
							aria-current={active ? 'page' : undefined}
							class="flex items-center gap-3 rounded-xl px-3 py-3 text-sm font-medium transition-colors {active
								? 'bg-primary-50 text-primary-700 dark:bg-primary-500/15 dark:text-primary-200'
								: 'text-surface-800 hover:bg-surface-100 dark:text-surface-100 dark:hover:bg-surface-800'}"
						>
							<Icon icon={item.icon} class="size-5 shrink-0" />
							{item.label}
						</a>
					</li>
				{/each}
			</ul>
		</nav>
	{/if}
</div>
