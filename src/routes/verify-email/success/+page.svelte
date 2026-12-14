<script lang="ts">
	import type { PageData } from './$types';
	let { data }: { data: PageData } = $props();
</script>

<section class="min-h-screen flex items-center justify-center bg-surface-100 px-4">
	<div class="max-w-md w-full rounded-lg bg-white p-8 text-center shadow">
		<h1 class="text-2xl font-bold text-surface-900">Email successfully verified.</h1>
		<p class="mt-4 text-surface-700">
			Your contact email is ready for SciLedger updates and notifications.
		</p>
		<a
			href={data.signedIn ? data.next : '/login'}
			class="mt-6 inline-block rounded-lg bg-primary-600 px-5 py-2.5 font-medium text-white"
		>
			{data.signedIn ? 'Continue to SciLedger' : 'Sign in to SciLedger'}
		</a>
	</div>
</section>
