import { describe, expect, it, vi } from 'vitest';
import { paperPdfHref, requestPaperPdf } from './paperPdf';

function jsonResponse(body: unknown, status = 200) {
	return new Response(JSON.stringify(body), {
		status,
		headers: { 'Content-Type': 'application/json' }
	});
}

describe('paperPdf helpers', () => {
	it('builds the URL of a stored PDF', () => {
		expect(paperPdfHref('abc 1')).toBe('/api/pdfs/abc%201');
	});

	it('posts to the generate route and returns the new PDF id', async () => {
		const fetchFn = vi.fn().mockResolvedValue(jsonResponse({ pdfId: 'pdf-1' }));

		await expect(requestPaperPdf('paper-1', { fetchFn })).resolves.toBe('pdf-1');
		expect(fetchFn).toHaveBeenCalledWith(
			'/api/pdfs/generate/paper-1',
			expect.objectContaining({ method: 'POST', body: JSON.stringify({ force: true }) })
		);
	});

	it('passes force=false through', async () => {
		const fetchFn = vi.fn().mockResolvedValue(jsonResponse({ pdfId: 'pdf-1', reused: true }));
		await requestPaperPdf('paper-1', { force: false, fetchFn });
		expect(fetchFn.mock.calls[0][1].body).toBe(JSON.stringify({ force: false }));
	});

	it('surfaces the server message when the request is refused', async () => {
		const fetchFn = vi
			.fn()
			.mockResolvedValue(jsonResponse({ message: 'You do not have access to this paper' }, 403));
		await expect(requestPaperPdf('paper-1', { fetchFn })).rejects.toThrow(
			'You do not have access to this paper'
		);
	});

	it('fails when the server answers without a PDF id', async () => {
		const fetchFn = vi.fn().mockResolvedValue(jsonResponse({}));
		await expect(requestPaperPdf('paper-1', { fetchFn })).rejects.toThrow('Failed to generate PDF');
	});

	it('does not call the server without a paper id', async () => {
		const fetchFn = vi.fn();
		await expect(requestPaperPdf('  ', { fetchFn })).rejects.toThrow();
		expect(fetchFn).not.toHaveBeenCalled();
	});
});
