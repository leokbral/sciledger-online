import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import EditorPaperPdfPanel from './EditorPaperPdfPanel.svelte';

describe('EditorPaperPdfPanel', () => {
	it('offers to generate the PDF when the paper has none', () => {
		const { body } = render(EditorPaperPdfPanel, { props: { paperId: 'p1' } });
		expect(body).toContain('Paper PDF');
		expect(body).toContain('Generate PDF');
		expect(body).not.toContain('Open in new tab');
		expect(body).not.toContain('<iframe');
	});

	it('keeps an existing PDF behind a click so the page stays short', () => {
		const { body } = render(EditorPaperPdfPanel, { props: { paperId: 'p1', pdfId: 'saved-pdf' } });
		expect(body).toContain('Regenerate PDF');
		expect(body).toContain('Show PDF');
		expect(body).toContain('href="/api/pdfs/saved-pdf"');
		expect(body).not.toContain('<iframe');
	});

	it('shows the existing PDF right away when asked to', () => {
		const { body } = render(EditorPaperPdfPanel, {
			props: { paperId: 'p1', pdfId: 'saved-pdf', viewerOpen: true }
		});
		expect(body).toContain('<iframe');
		expect(body).toContain('/api/pdfs/saved-pdf#view=FitH');
		expect(body).not.toContain('Show PDF');
	});
});
