<script lang="ts">
	import { onMount } from 'svelte';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	let email = $state('');
	let confirmEmail = $state('');
	let busy = $state(false);
	let notice = $state('');
	let error = $state('');
	let sentTo = $state<string | null>(
		data.preview && data.previewState !== 'empty' ? 'a***@example.com' : null
	);
	let currentEmail = $state<string | null>(
		data.preview && data.previewState !== 'empty' ? 'a***@example.com' : null
	);
	let expiresAt = $state<string | null>(null);
	let expired = $state(data.preview && data.previewState === 'expired');
	let retryAfterSeconds = $state(0);

	function maskPreviewEmail(value: string): string {
		const [local, domain] = value.trim().toLowerCase().split('@');
		return `${local.slice(0, 1)}***@${domain}`;
	}

	async function refresh() {
		if (data.preview) {
			notice = 'Preview: confirmation would unlock the account and return to SciLedger.';
			return;
		}
		try {
			const response = await fetch('/api/account/verify-contact');
			if (!response.ok) return;
			const result = await response.json();
			if (result.verified) {
				window.location.assign('/');
				return;
			}
			sentTo = result.sentTo;
			currentEmail = result.currentEmail;
			expiresAt = result.expiresAt;
			expired = result.expired;
			retryAfterSeconds = result.retryAfterSeconds;
		} catch {
			error = 'Could not check your verification status. Check your connection and try again.';
		}
	}

	onMount(() => {
		if (data.preview) {
			if (data.previewState === 'sent' || data.previewState === 'expired') {
				currentEmail = 'a***@example.com';
				sentTo = 'a***@example.com';
				expired = data.previewState === 'expired';
				expiresAt = new Date(Date.now() + (expired ? -60_000 : 86_400_000)).toISOString();
			}
			const timer = window.setInterval(() => {
				retryAfterSeconds = Math.max(0, retryAfterSeconds - 1);
			}, 1000);
			return () => window.clearInterval(timer);
		}
		void refresh();
		const timer = window.setInterval(() => void refresh(), 10000);
		return () => window.clearInterval(timer);
	});

	async function submit(action?: 'resend') {
		error = '';
		notice = '';
		if (!action && email.trim().toLowerCase() !== confirmEmail.trim().toLowerCase()) {
			error = 'Email addresses do not match.';
			return;
		}
		busy = true;
		if (data.preview) {
			const address = action
				? sentTo || currentEmail || 'a***@example.com'
				: maskPreviewEmail(email);
			sentTo = address;
			expiresAt = new Date(Date.now() + 86_400_000).toISOString();
			expired = false;
			retryAfterSeconds = 60;
			notice = 'Preview: the verification link has been sent (simulation only).';
			busy = false;
			return;
		}
		try {
			const response = await fetch('/api/account/verify-contact', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify(action ? { action } : { email, confirmEmail })
			});
			const result = await response.json();
			if (!response.ok) error = result.error || 'Could not send the link. Please try again.';
			else
				notice =
					'A verification link is on its way. Open it to finish setting up your contact email.';
			await refresh();
		} catch {
			error = 'Connection error. Please try again.';
		} finally {
			busy = false;
		}
	}

	async function logout() {
		if (data.preview) {
			window.location.assign('/dev/email-verification-preview');
			return;
		}
		await fetch('/logout', { method: 'POST' });
		window.location.assign('/login');
	}
</script>

<svelte:head><title>Verify your email | SciLedger</title></svelte:head>

<main
	class="min-h-screen bg-surface-50 px-4 py-10 flex items-center justify-center dark:bg-surface-950"
>
	<section
		class="w-full max-w-lg rounded-2xl border border-surface-200 bg-white p-6 shadow-lg sm:p-9 dark:border-surface-700 dark:bg-surface-900"
	>
		{#if data.preview}
			<div
				class="mb-6 rounded-lg border border-primary-200 bg-primary-50 p-3 text-xs text-primary-800 dark:border-primary-800 dark:bg-primary-950/40 dark:text-primary-200"
			>
				<strong>Local preview:</strong> No email or database changes.
				<div class="mt-2 flex flex-wrap gap-3 font-medium">
					<a href="/account/verify-email?preview=empty" class="underline">Empty</a>
					<a href="/account/verify-email?preview=sent" class="underline">Link sent</a>
					<a href="/account/verify-email?preview=expired" class="underline">Expired</a>
					<a href="/dev/email-verification-preview" class="underline">All screens</a>
				</div>
			</div>
		{/if}
		<img src="/brand/logo/sciledger-logo.svg" alt="SciLedger" class="mb-8 w-40 dark:hidden" />
		<img
			src="/brand/logo/sciledger-logo-dark.svg"
			alt="SciLedger"
			class="mb-8 hidden w-40 dark:block"
		/>
		<h1 class="text-2xl font-semibold text-surface-900 dark:text-surface-50">
			Verify your contact email
		</h1>
		<p class="mt-3 text-surface-600 dark:text-surface-300">
			{#if data.firstName}Hi {data.firstName},{' '}{/if}we need a verified email address for paper
			updates, review notifications and account recovery. Confirming your ORCID identity does not
			confirm which email address you want SciLedger to use.
		</p>

		{#if currentEmail}
			<p
				class="mt-5 rounded-lg bg-surface-50 p-3 text-sm text-surface-700 dark:bg-surface-800 dark:text-surface-200"
			>
				Current address: <strong>{currentEmail}</strong>. You can verify it or enter a different
				address.
			</p>
		{/if}
		{#if sentTo}
			<div
				class="mt-5 rounded-lg border border-primary-200 bg-primary-50 p-4 text-sm text-surface-800 dark:border-primary-800 dark:bg-primary-950/40 dark:text-surface-100"
			>
				<p>Link sent to <strong>{sentTo}</strong>.</p>
				<p class="mt-1">
					{expired
						? 'This link has expired. Request another link.'
						: expiresAt
							? `Expires ${new Date(expiresAt).toLocaleString()}.`
							: 'Check your inbox and spam folder.'}
				</p>
			</div>
		{/if}

		<form
			method="post"
			class="mt-6 space-y-4"
			onsubmit={(event) => {
				event.preventDefault();
				void submit();
			}}
		>
			<div>
				<label
					for="contact-email"
					class="mb-1 block text-sm font-medium text-surface-800 dark:text-surface-100"
					>Email address</label
				>
				<input
					id="contact-email"
					type="email"
					bind:value={email}
					autocomplete="email"
					required
					class="w-full rounded-lg border border-surface-300 px-3 py-2 focus:border-primary-500 focus:outline-none dark:border-surface-600"
					placeholder="you@university.edu"
				/>
			</div>
			<div>
				<label
					for="confirm-contact-email"
					class="mb-1 block text-sm font-medium text-surface-800 dark:text-surface-100"
					>Confirm email address</label
				>
				<input
					id="confirm-contact-email"
					type="email"
					bind:value={confirmEmail}
					required
					class="w-full rounded-lg border border-surface-300 px-3 py-2 focus:border-primary-500 focus:outline-none dark:border-surface-600"
				/>
			</div>
			{#if data.orcidOnly}
				<p class="text-xs leading-relaxed text-surface-600 dark:text-surface-300">
					If this address already belongs to a SciLedger account, opening the link connects your
					ORCID iD to that account and signs you in there. Anything created while you were signed in
					with ORCID only is not moved automatically; contact support if you need it moved.
				</p>
			{/if}
			{#if error}<p role="alert" class="text-sm text-red-700 dark:text-red-300">{error}</p>{/if}
			{#if notice}<p role="status" class="text-sm text-primary-700 dark:text-primary-300">
					{notice}
				</p>{/if}
			<button
				type="submit"
				disabled={busy}
				class="w-full rounded-lg bg-primary-600 px-4 py-2.5 font-semibold text-white disabled:opacity-50"
				>{busy ? 'Sending…' : 'Send verification link'}</button
			>
		</form>

		<div class="mt-5 flex flex-wrap gap-x-5 gap-y-2 text-sm">
			{#if currentEmail && !sentTo}<button
					type="button"
					disabled={busy || retryAfterSeconds > 0}
					onclick={() => void submit('resend')}
					class="font-medium text-primary-700 disabled:text-surface-400 dark:text-primary-300"
					>Send link to current address</button
				>{/if}
			{#if sentTo}<button
					type="button"
					disabled={busy || retryAfterSeconds > 0}
					onclick={() => void submit('resend')}
					class="font-medium text-primary-700 disabled:text-surface-400 dark:text-primary-300"
					>{retryAfterSeconds ? `Resend in ${retryAfterSeconds}s` : 'Resend link'}</button
				>{/if}
			<button
				type="button"
				onclick={() => void refresh()}
				class="font-medium text-primary-700 dark:text-primary-300">Check verification status</button
			>
			<button
				type="button"
				onclick={() => void logout()}
				class="font-medium text-surface-600 dark:text-surface-300">Sign out</button
			>
		</div>
	</section>
</main>
