<script lang="ts">
	import PaperPdfFrame from './PaperPdfFrame.svelte';
	import { paperPdfHref, requestPaperPdf } from '$lib/utils/paperPdf';

	/**
	 * "Paper PDF" panel for Hub editors and platform admins.
	 *
	 * The PDF is generated on demand, from the paper's current content. The viewer
	 * only opens once a PDF exists, so the panel stays small on pages that already
	 * show the paper.
	 */
	interface Props {
		paperId: string;
		/** Id of a PDF generated earlier, if any (paper.pdfUrl). */
		pdfId?: string;
		/** Show the viewer right away instead of waiting for a click. */
		viewerOpen?: boolean;
		class?: string;
	}

	let { paperId, pdfId = '', viewerOpen = false, class: className = '' }: Props = $props();

	/** PDF generated on this page; until then, the one the paper already had. */
	let generatedPdfId = $state('');
	let viewerRequested = $state(false);
	let isGenerating = $state(false);
	let errorMessage = $state<string | null>(null);

	let currentPdfId = $derived(generatedPdfId || pdfId);
	let pdfHref = $derived(currentPdfId ? paperPdfHref(currentPdfId) : '');
	let showViewer = $derived(viewerOpen || viewerRequested);

	async function generate() {
		if (isGenerating) return;
		isGenerating = true;
		errorMessage = null;
		viewerRequested = true;
		try {
			generatedPdfId = await requestPaperPdf(paperId, { force: true });
		} catch (error) {
			errorMessage = error instanceof Error ? error.message : 'Failed to generate PDF';
		} finally {
			isGenerating = false;
		}
	}
</script>

<section
	id="paper-pdf"
	class={`rounded-lg border border-surface-200 bg-white p-3 sm:p-4 ${className}`}
	aria-labelledby="editor-paper-pdf-heading"
>
	<div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
		<h3
			id="editor-paper-pdf-heading"
			class="text-lg font-semibold text-slate-800 dark:text-surface-100"
		>
			Paper PDF
		</h3>
		<div class="flex flex-col gap-2 min-[420px]:flex-row sm:items-center">
			<button
				type="button"
				class="w-full rounded-lg bg-primary-500 px-3 py-1.5 text-sm font-medium text-white hover:bg-primary-600 disabled:opacity-60 min-[420px]:w-auto"
				onclick={generate}
				disabled={isGenerating}
			>
				{isGenerating ? 'Generating PDF...' : pdfHref ? 'Regenerate PDF' : 'Generate PDF'}
			</button>
			{#if pdfHref && !showViewer}
				<button
					type="button"
					class="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 min-[420px]:w-auto dark:border-surface-600 dark:bg-surface-900 dark:text-surface-200 dark:hover:bg-surface-900"
					onclick={() => (viewerRequested = true)}
				>
					Show PDF
				</button>
			{/if}
			{#if pdfHref}
				<a
					href={pdfHref}
					target="_blank"
					rel="noopener"
					data-sveltekit-reload
					class="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-center text-sm font-medium text-slate-700 hover:bg-slate-50 min-[420px]:w-auto dark:border-surface-600 dark:bg-surface-900 dark:text-surface-200 dark:hover:bg-surface-900"
				>
					Open in new tab
				</a>
			{/if}
		</div>
	</div>

	{#if errorMessage}
		<p class="mt-2 text-sm text-red-600">{errorMessage}</p>
	{/if}

	{#if showViewer}
		<div class="mt-3">
			<PaperPdfFrame src={isGenerating ? '' : pdfHref} {isGenerating} />
		</div>
	{/if}
</section>
