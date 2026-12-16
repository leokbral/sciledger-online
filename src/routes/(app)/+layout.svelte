<script lang="ts">
	import { page } from '$app/state';
	import { AppBar } from '@skeletonlabs/skeleton-svelte';
	import Icon from '@iconify/svelte';
	import MainNav from '$lib/components/Navigation/MainNav.svelte';
	import Nav from '$lib/Nav.svelte';
	import type { PageData } from './$types';
	import { Toaster } from '@skeletonlabs/skeleton-svelte';
	import { toaster } from '$lib/toaster-svelte';
	import { followSystemTheme, toggleTheme } from '$lib/theme';

	interface Props {
		data: PageData;
		children?: import('svelte').Snippet;
	}

	let { data, children }: Props = $props();

	// The initial theme is applied by the inline script in app.html; this keeps
	// following the OS theme until the user picks one with the toggle.
	$effect(() => followSystemTheme());
</script>

<svelte:head>
	<title>SciLedger - Open Science Publishing</title>
</svelte:head>

<!-- <svelte:head>{@html '<script>(' + autoModeWatcher.toString() + ')();</script>'}</svelte:head> -->
<div class="grid grid-rows-[auto_1fr_auto]">
	<!-- Header -->
	<header class="">
		<!-- Tighter trail spacing below sm so the logo never has to shrink on phones -->
		<AppBar
			background=""
			padding="px-3 py-4 sm:p-4"
			toolbarGap="gap-2 sm:gap-4"
			trailSpaceX="space-x-1 sm:space-x-4 rtl:space-x-reverse"
			trailClasses="items-center"
		>
			{#snippet lead()}
				<a
					data-sveltekit-reload
					href="/"
					class="nav-link shrink-0"
					class:active={page.url.pathname === '/login'}
					aria-label="SciLedger home"
				>
					<img
						src="/brand/logo/sciledger-logo.svg"
						alt="SciLedger"
						class="h-7 w-auto sm:h-8 dark:hidden"
					/>
					<img
						src="/brand/logo/sciledger-logo-dark.svg"
						alt="SciLedger"
						class="hidden h-7 w-auto sm:h-8 dark:block"
					/>
				</a>
			{/snippet}

			{#snippet trail()}
				{#if page.data.user}
					<MainNav
						pathname={page.url.pathname}
						isSuperAdmin={data.isSuperAdmin}
						canManageRbac={data.canManageRbac}
					/>
				{:else}
					<!-- Icon only on phones: the text does not fit next to Sign in / Sign up -->
					<a
						href="/hub"
						class="btn-icon preset-tonal-primary rounded-full sm:hidden"
						aria-label="Explore Hubs"
						title="Explore Hubs"
					>
						<Icon icon="mdi:compass-outline" class="size-5" />
					</a>
					<a
						href="/hub"
						class="btn preset-tonal-primary hidden rounded-full px-4 text-sm sm:inline-flex"
						>Explore Hubs</a
					>
				{/if}
				<span class="z-10!">
					<button
						aria-label="Toggle dark mode."
						class="btn-icon hover:preset-tonal"
						title="Toggle dark mode."
						data-lightswitch=""
						onclick={toggleTheme}
					>
						<svg
							xmlns="http://www.w3.org/2000/svg"
							width="20"
							height="20"
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							stroke-width="2"
							stroke-linecap="round"
							stroke-linejoin="round"
							class="lucide lucide-sun-moon"
							><path d="M12 8a2.83 2.83 0 0 0 4 4 4 4 0 1 1-4-4"></path><path d="M12 2v2"
							></path><path d="M12 20v2"></path><path d="m4.9 4.9 1.4 1.4"></path><path
								d="m17.7 17.7 1.4 1.4"
							></path><path d="M2 12h2"></path><path d="M20 12h2"></path><path d="m6.3 17.7-1.4 1.4"
							></path><path d="m19.1 4.9-1.4 1.4"></path></svg
						>
					</button>
				</span>
				<Nav pathname={page.url.pathname} user={data.user} notifications={data.notifications}></Nav>
			{/snippet}
		</AppBar>
		{#if !data.user && !page.url.pathname.startsWith('/hub')}
			<div class="banner bg-primary-900 p-8 text-surface-50">
				<div class=" flex flex-col items-center gap-4 m-auto w-full">
					<img src="/brand/logo/sciledger-logo-dark.svg" alt="SciLedger" class="h-16 w-auto" />
					<p>Blockchain Based Open Science</p>
					Consider rethinking your decision to invest substantial amounts
				</div>
			</div>
		{/if}
	</header>
	<!-- Page -->
	<div class="container mx-auto grid grid-cols-1 xl:grid-cols-[200px_minmax(0px,_1fr)_200px]">
		<!-- Sidebar (Left) -->
		<!-- NOTE: hidden in smaller screen sizes -->
		<aside class="sticky top-0 col-span-1 hidden h-screen p-4 xl:block"></aside>
		<!-- Main -->
		<main class="col-span-1 space-y-4 p-4">
			{@render children?.()}
		</main>
		<!-- Sidebar (Right) -->
		<!-- NOTE: hidden in smaller screen sizes -->
		<aside class="sticky top-0 col-span-1 hidden h-screen p-4 xl:block"></aside>
	</div>
	<!-- Footer -->
	<footer class="mt-8 border-t border-primary-700 bg-primary-500 p-4 text-primary-contrast-500">
		<div class="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
			<div
				class="flex flex-col items-center justify-between gap-2 text-center sm:flex-row sm:text-left"
			>
				<img src="/brand/logo/sciledger-logo-dark.svg" alt="SciLedger" class="h-7 w-auto" />
				<p class="text-xs opacity-90">© 2026 • All rights reserved.</p>
			</div>
		</div>
	</footer>
</div>
<Toaster {toaster} />

<!-- <AppShell>
	{#snippet header()}
	
			<AppBar slotLead="md:ml-20" slotTrail="md:mr-20" gridColumns="grid-cols-[1fr_auto_auto]">
				{#snippet lead()}
					
						<a
							data-sveltekit-reload
							href="/"
							class="nav-link"
							class:active={page.url.pathname === '/login'}
						>
							SciLedger
						</a>
					
					{/snippet}
				{#if page.data.user}
					<Tabs
						justify="justify-center"
						hover="hover:preset-tonal-primary"
						flex="flex-1 lg:flex-none"
						rounded=""
						border=""
						class="bg-surface-100-900 w-full"
					>
						<Tabs.Control href="/publish" selected={page.url.pathname === '/publish'}>
							<span>Publish</span>
						</Tabs.Control>
						<Tabs.Control href="/review" selected={page.url.pathname === '/review'}>
							<span>Review</span>
						</Tabs.Control>
					</Tabs>
				{/if}
				{#snippet trail()}
					
						<span class="z-10!">
							<LightSwitch />
						</span>
						<Nav pathname={page.url.pathname} user={data.user}></Nav>
					
					{/snippet}
			</AppBar>
		
	{/snippet}
	{#snippet sidebarLeft()}
		<svelte:fragment ></svelte:fragment>
	{/snippet}
	{#snippet sidebarRight()}
		<svelte:fragment ></svelte:fragment>
	{/snippet}

	{@render children?.()}
</AppShell> -->
