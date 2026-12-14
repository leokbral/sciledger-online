<script lang="ts">
	/** Embedded manuscript PDF, or a placeholder while there is none. */
	interface Props {
		src: string;
		isGenerating?: boolean;
	}

	let { src, isGenerating = false }: Props = $props();
</script>

{#if src}
	<div
		class="h-[125dvh] w-full overflow-hidden border border-gray-300 sm:h-[90dvh] lg:h-[86vh] xl:h-[calc(100vh-10rem)] dark:border-surface-600"
	>
		<iframe
			src={`${src}#view=FitH&zoom=page-width`}
			title="PDF file"
			frameborder="1"
			class="h-full w-full border-0"
		></iframe>
	</div>
{:else}
	<div
		class="border border-dashed border-gray-300 rounded-lg p-6 text-center text-sm text-slate-600 dark:border-surface-600 dark:text-surface-300"
	>
		{isGenerating ? 'Generating Paper PDF...' : 'No PDF generated for this paper yet.'}
	</div>
{/if}
