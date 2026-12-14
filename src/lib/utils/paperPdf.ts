/**
 * Client helpers for the manuscript PDF that SciLedger renders on the server.
 *
 * Every screen that lets someone (re)generate a paper's PDF goes through here, so
 * the request shape and the error message stay the same everywhere.
 */

/** URL that serves a stored PDF by its GridFS id. */
export function paperPdfHref(pdfId: string): string {
	return `/api/pdfs/${encodeURIComponent(pdfId)}`;
}

/**
 * Asks the server to render the paper's PDF and returns the stored file id.
 * With `force`, the PDF is rendered again from the current paper content.
 */
export async function requestPaperPdf(
	paperId: string,
	{ force = true, fetchFn = fetch }: { force?: boolean; fetchFn?: typeof fetch } = {}
): Promise<string> {
	const id = String(paperId ?? '').trim();
	if (!id) throw new Error('This paper has no id.');

	const response = await fetchFn(`/api/pdfs/generate/${encodeURIComponent(id)}`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ force })
	});

	if (!response.ok) {
		const payload = (await response.json().catch(() => null)) as { message?: string } | null;
		throw new Error(payload?.message || 'Failed to generate PDF');
	}

	const payload = (await response.json().catch(() => null)) as { pdfId?: string } | null;
	const pdfId = String(payload?.pdfId ?? '').trim();
	if (!pdfId) throw new Error('Failed to generate PDF');
	return pdfId;
}
