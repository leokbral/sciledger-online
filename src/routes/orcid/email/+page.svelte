<script lang="ts">
	import { fade } from 'svelte/transition';
	import { onMount } from 'svelte';
	import { post } from '$lib/utils';
	import type { PageData } from './$types';

	interface Props {
		data: PageData;
	}

	let { data }: Props = $props();

	let email = $state(data.suggestedEmail || '');
	let confirmEmail = $state('');
	let isLoading = $state(false);
	let formWarning = $state('');
	let sentTo = $state<string | null>(data.sentTo);
	let retryAfterSeconds = $state(data.retryAfterSeconds);
	onMount(() => {
		const timer = window.setInterval(() => {
			retryAfterSeconds = Math.max(0, retryAfterSeconds - 1);
		}, 1000);
		return () => window.clearInterval(timer);
	});

	async function handleSubmit(event: SubmitEvent) {
		event.preventDefault();
		if (email.trim().toLowerCase() !== confirmEmail.trim().toLowerCase()) {
			formWarning = 'Email addresses do not match.';
			return;
		}
		isLoading = true;
		formWarning = '';
		if (data.preview) {
			const [local, domain] = email.trim().toLowerCase().split('@');
			sentTo = `${local.slice(0, 1)}***@${domain}`;
			retryAfterSeconds = 60;
			isLoading = false;
			return;
		}

		try {
			const response = await post('/orcid/email', { email, confirmEmail });

			if (response.success) {
				sentTo = response.email ?? email;
				retryAfterSeconds = 60;
			} else {
				formWarning = response.message || 'Could not send the confirmation email.';
			}
		} catch (error) {
			formWarning = 'Error submitting form. Please try again.';
			console.error(error);
		} finally {
			isLoading = false;
		}
	}

	function startOver() {
		sentTo = null;
		email = '';
		confirmEmail = '';
	}

	async function resend() {
		isLoading = true;
		formWarning = '';
		if (data.preview) {
			retryAfterSeconds = 60;
			isLoading = false;
			return;
		}
		try {
			const response = await post('/orcid/email', { action: 'resend' });
			if (!response.success) formWarning = response.message || 'Could not resend the link.';
			else retryAfterSeconds = 60;
		} catch {
			formWarning = 'Connection error. Please try again.';
		} finally {
			isLoading = false;
		}
	}
</script>

<svelte:head>
	<title>Confirm your email | SciLedger</title>
</svelte:head>

<div
	class="min-h-screen flex flex-col items-center justify-center bg-gradient-to-br from-surface-100 to-surface-50 py-10 dark:from-surface-950 dark:to-surface-900"
>
	<div class="w-full max-w-md bg-white rounded-3xl shadow-2xl p-8 dark:bg-surface-900">
		{#if data.preview}
			<div
				class="mb-6 rounded-lg border border-primary-200 bg-primary-50 p-3 text-xs text-primary-800 dark:border-primary-800 dark:bg-primary-950/40 dark:text-primary-200"
			>
				<strong>Local preview:</strong> Sending is simulated. No account or email is changed.
				<a href="/dev/email-verification-preview" class="mt-2 block font-medium underline"
					>All preview screens</a
				>
			</div>
		{/if}
		<img
			src="/brand/logo/sciledger-logo.svg"
			alt="SciLedger"
			width="160"
			height="47"
			class="mb-6 h-auto w-40 dark:hidden"
		/>
		<img
			src="/brand/logo/sciledger-logo-dark.svg"
			alt="SciLedger"
			width="160"
			height="47"
			class="hidden mb-6 h-auto w-40 dark:block"
		/>

		{#if sentTo}
			<h1 class="text-3xl font-bold mb-2 text-surface-900 dark:text-surface-50">
				Check your inbox
			</h1>
			<p class="text-surface-600 mb-4 dark:text-surface-300">
				We sent a confirmation link to <span class="font-medium break-all">{sentTo}</span>. Open it
				to finish signing in.
			</p>
			<p class="text-sm text-surface-600 mb-6 dark:text-surface-300">
				The link is valid for 24 hours. Until you confirm, no account is created and nothing is
				changed.
			</p>
			{#if formWarning}<p role="alert" class="mb-4 text-sm text-red-700 dark:text-red-300">
					{formWarning}
				</p>{/if}
			<button
				type="button"
				onclick={resend}
				disabled={isLoading || retryAfterSeconds > 0}
				class="mb-4 block text-sm font-medium text-primary-700 disabled:text-surface-400 dark:text-primary-300"
				>{retryAfterSeconds ? `Resend in ${retryAfterSeconds}s` : 'Resend link'}</button
			>
			<button
				type="button"
				onclick={startOver}
				class="text-sm font-medium text-primary-700 underline hover:text-primary-800 dark:text-primary-300 dark:hover:text-primary-200"
			>
				Use a different email address
			</button>
		{:else}
			<h1 class="text-3xl font-bold mb-2 text-surface-900 dark:text-surface-50">
				Confirm your email
			</h1>
			<p class="text-surface-600 mb-6 dark:text-surface-300">
				{#if data.firstName}
					Welcome, {data.firstName}.
				{/if}
				Enter the address SciLedger should use for paper updates and notifications. We will verify it
				even if ORCID suggested one.
			</p>

			<form method="post" onsubmit={handleSubmit} class="space-y-4">
				<div>
					<label
						for="email"
						class="block text-sm font-medium text-surface-700 mb-1 dark:text-surface-200"
					>
						Email address
					</label>
					<input
						type="email"
						id="email"
						bind:value={email}
						required
						autocomplete="email"
						placeholder="you@university.edu"
						class="w-full px-4 py-2 rounded-lg border border-surface-300 focus:outline-none focus:ring-2 focus:ring-primary-500 dark:border-surface-600"
					/>
					<p class="text-xs text-surface-500 mt-1 dark:text-surface-300">
						We will send a confirmation link to this address. It only takes effect once you open the
						link. If the address already belongs to a SciLedger account, confirming connects your
						ORCID iD to it &mdash; you will then be able to sign in with ORCID
						<strong>or</strong> with your email and password.
					</p>
				</div>
				<div>
					<label
						for="confirm-email"
						class="block text-sm font-medium text-surface-700 mb-1 dark:text-surface-200"
						>Confirm email address</label
					>
					<input
						type="email"
						id="confirm-email"
						bind:value={confirmEmail}
						required
						class="w-full px-4 py-2 rounded-lg border border-surface-300 focus:outline-none focus:ring-2 focus:ring-primary-500 dark:border-surface-600"
					/>
				</div>

				{#if formWarning}
					<div
						transition:fade={{ duration: 300 }}
						class="p-3 bg-red-100 border border-red-400 text-red-700 rounded-lg text-sm dark:bg-red-950/40 dark:border-red-800 dark:text-red-300"
					>
						{formWarning}
					</div>
				{/if}

				<button
					type="submit"
					disabled={isLoading}
					class="w-full mt-6 bg-primary-500 hover:bg-primary-600 disabled:bg-surface-400 text-white font-semibold py-3 rounded-lg transition-colors"
				>
					{#if isLoading}
						Sending...
					{:else}
						Send confirmation link
					{/if}
				</button>

				<p class="text-center text-xs text-surface-500 mt-4 dark:text-surface-300">
					An email address is required so we can reach you about your submissions and reviews, and
					so you can recover your account if you lose access to ORCID.
				</p>
			</form>
		{/if}
	</div>
</div>
