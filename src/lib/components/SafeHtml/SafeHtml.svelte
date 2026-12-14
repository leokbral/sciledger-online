<script lang="ts">
	import { sanitizeInlineHtml, sanitizeRichHtml } from '$lib/utils/safeHtml';

	interface Props {
		/** User-provided HTML. */
		html: string | null | undefined;
		/** `inline` for titles and other single-line text, `rich` for block content. */
		mode?: 'rich' | 'inline';
	}

	let { html, mode = 'rich' }: Props = $props();

	let sanitized = $derived(mode === 'inline' ? sanitizeInlineHtml(html) : sanitizeRichHtml(html));
</script>

<!-- The only {@html} for user content: the value was sanitized just above. -->
<!-- eslint-disable-next-line svelte/no-at-html-tags -->
{@html sanitized}
