<script lang="ts">
	import { page } from '$app/state';

	// Set by /confirm-email-change when the account behind the address already
	// has a different ORCID iD; nothing was changed in that case.
	const orcidInUse = $derived(page.url.searchParams.get('reason') === 'orcid-in-use');
</script>

<svelte:head><title>Verification link unavailable | SciLedger</title></svelte:head>

<main class="min-h-screen bg-surface-50 px-4 py-10 flex items-center justify-center">
	<section
		class="w-full max-w-md rounded-2xl border border-surface-200 bg-white p-8 text-center shadow-lg"
	>
		<img src="/brand/logo/sciledger-logo.svg" alt="SciLedger" class="mx-auto mb-6 w-40" />
		{#if orcidInUse}
			<h1 class="text-2xl font-semibold text-surface-900">ORCID iD not connected</h1>
			<p class="mt-4 text-surface-600">
				The SciLedger account that uses this email already has a different ORCID iD connected, so
				nothing was changed. Use another email address or contact support.
			</p>
		{:else}
			<h1 class="text-2xl font-semibold text-surface-900">This link is no longer valid</h1>
			<p class="mt-4 text-surface-600">
				It may have expired or a newer link may have replaced it. Sign in and request another
				verification link.
			</p>
		{/if}
		<div class="mt-7 flex flex-wrap justify-center gap-4 text-sm font-medium">
			<a href="/account/verify-email" class="rounded-lg bg-primary-600 px-4 py-2.5 text-white"
				>Request another link</a
			>
			<a href="/login" class="rounded-lg border border-surface-300 px-4 py-2.5 text-surface-800"
				>Sign in</a
			>
		</div>
	</section>
</main>
