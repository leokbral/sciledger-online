<svelte:head><title>Email verification preview | SciLedger</title></svelte:head>

<main class="min-h-screen bg-surface-50 px-4 py-12">
	<div class="mx-auto max-w-3xl">
		<img src="/brand/logo/sciledger-logo.svg" alt="SciLedger" class="mb-10 w-40" />
		<p class="text-sm font-semibold uppercase tracking-wide text-primary-700">Local preview</p>
		<h1 class="mt-2 text-3xl font-semibold text-surface-900">Email verification screens</h1>
		<p class="mt-3 text-surface-600">
			Explore the actual form and access block. All actions on these preview pages are simulated; no
			account, email, or database record is changed.
		</p>
		<div class="mt-8 grid gap-4 sm:grid-cols-2">
			<a
				href="/orcid/email?preview=form"
				class="rounded-2xl border border-surface-200 bg-white p-6 shadow-sm hover:border-primary-400"
			>
				<h2 class="text-lg font-semibold text-surface-900">New ORCID sign-in</h2>
				<p class="mt-2 text-sm text-surface-600">
					View the email entry and confirmation form, then simulate sending a link.
				</p>
				<span class="mt-5 inline-block font-medium text-primary-700">Open form →</span>
			</a>
			<a
				href="/account/verify-email?preview=empty"
				class="rounded-2xl border border-surface-200 bg-white p-6 shadow-sm hover:border-primary-400"
			>
				<h2 class="text-lg font-semibold text-surface-900">Existing account block</h2>
				<p class="mt-2 text-sm text-surface-600">
					See what an account without a verified contact sees, including sent and expired link
					states.
				</p>
				<span class="mt-5 inline-block font-medium text-primary-700">Open block →</span>
			</a>
		</div>
	</div>
</main>
