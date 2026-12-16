import { beforeEach, describe, expect, it, vi } from 'vitest';
import { error } from '@sveltejs/kit';

const mocks = vi.hoisted(() => ({
	findPaper: vi.fn(),
	updatePaper: vi.fn(),
	upload: vi.fn(),
	guard: vi.fn(),
	audit: vi.fn(),
	launch: vi.fn(),
	setContent: vi.fn(),
	evaluate: vi.fn(),
	pdf: vi.fn(),
	close: vi.fn(),
	findImage: vi.fn(),
	downloadImage: vi.fn()
}));

vi.mock('$lib/db/mongo', () => ({
	db: {
		collection: (name: string) =>
			name === 'papers'
				? { findOne: mocks.findPaper, updateOne: mocks.updatePaper }
				: { findOne: vi.fn().mockResolvedValue(null) }
	}
}));
vi.mock('$lib/db/fs', () => ({ fsFiles: { findOne: vi.fn() } }));
vi.mock('mongodb', async (importOriginal) => ({
	...(await importOriginal<typeof import('mongodb')>()),
	GridFSBucket: class {
		openUploadStream = mocks.upload;
		find = mocks.findImage;
		openDownloadStream = mocks.downloadImage;
	}
}));
vi.mock('$lib/server/authorization/superAdmin', () => ({ requireSuperAdmin: mocks.guard }));
vi.mock('$lib/server/authorization/adminAudit', () => ({ recordAdminAuditEvent: mocks.audit }));
vi.mock('playwright', () => ({ chromium: { launch: mocks.launch } }));

const createEvent = () =>
	({
		params: { paperId: 'paper-1' },
		locals: { user: { id: 'super-1' } },
		url: new URL('http://localhost/api/pdfs/generate/paper-1')
	}) as any;

beforeEach(() => {
	vi.clearAllMocks();
	mocks.guard.mockResolvedValue({ id: 'super-1' });
	mocks.findPaper.mockResolvedValue({
		id: 'paper-1',
		status: 'draft',
		title: 'Test manuscript',
		content: '<p>Review content</p>',
		pdfUrl: 'existing-pdf'
	});
	mocks.pdf.mockResolvedValue(Buffer.from('%PDF-1.7 preview'));
	mocks.launch.mockResolvedValue({
		newPage: vi.fn().mockResolvedValue({
			setContent: mocks.setContent,
			evaluate: mocks.evaluate,
			waitForTimeout: vi.fn(),
			emulateMedia: vi.fn(),
			pdf: mocks.pdf
		}),
		close: mocks.close
	});
});

describe('GET reviewer PDF preview', () => {
	it('uses the reviewer renderer and never uploads or replaces the stored PDF', async () => {
		const { GET } = await import('./+server');
		const response = await GET(createEvent());
		expect(response.headers.get('Content-Type')).toBe('application/pdf');
		expect(response.headers.get('Cache-Control')).toContain('no-store');
		expect(await response.text()).toBe('%PDF-1.7 preview');
		const html = mocks.setContent.mock.calls[0][0];
		expect(html).toContain('Test manuscript');
		expect(html).toContain('Review content');
		expect(html).toContain('In Review');
		expect(mocks.evaluate).toHaveBeenCalled();
		expect(mocks.close).toHaveBeenCalled();
		expect(mocks.upload).not.toHaveBeenCalled();
		expect(mocks.updatePaper).not.toHaveBeenCalled();
		expect(mocks.audit).toHaveBeenCalled();
	});

	it.each([401, 403])(
		'rejects unauthorized access (%s) before reading the paper',
		async (status) => {
			mocks.guard.mockImplementation(async () => {
				error(status);
			});
			const { GET } = await import('./+server');
			await expect(GET(createEvent())).rejects.toMatchObject({ status });
			expect(mocks.findPaper).not.toHaveBeenCalled();
			expect(mocks.pdf).not.toHaveBeenCalled();
		}
	);

	it('embeds the article figures so they appear in the PDF', async () => {
		mocks.findPaper.mockResolvedValue({
			id: 'paper-1',
			status: 'draft',
			title: 'Test manuscript',
			abstract: '<p><img src="/api/images/abstract-fig"></p>',
			content: '<p>Figure 1</p><img src="/api/images/fig-1" alt="Figure 1">'
		});
		mocks.findImage.mockImplementation(({ 'metadata.id': id }: { 'metadata.id': string }) => ({
			limit: () => ({
				toArray: async () => [{ _id: id, length: 3, contentType: 'image/png' }]
			})
		}));
		mocks.downloadImage.mockImplementation(async function* () {
			yield Buffer.from('png');
		});
		const { GET } = await import('./+server');
		await GET(createEvent());
		const html = mocks.setContent.mock.calls[0][0] as string;
		expect(html).not.toContain('/api/images/');
		expect(html.match(/src="data:image\/png;base64,cG5n"/g)).toHaveLength(2);
		expect(html).toContain('alt="Figure 1"');
	});

	it('keeps rendering when a figure is missing from storage', async () => {
		mocks.findPaper.mockResolvedValue({
			id: 'paper-1',
			status: 'draft',
			title: 'Test manuscript',
			content: '<img src="/api/images/gone">'
		});
		mocks.findImage.mockReturnValue({ limit: () => ({ toArray: async () => [] }) });
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const { GET } = await import('./+server');
		const response = await GET(createEvent());
		expect(response.headers.get('Content-Type')).toBe('application/pdf');
		expect(mocks.setContent.mock.calls[0][0]).toContain('/api/images/gone');
		expect(warn).toHaveBeenCalledWith('[pdf] images not found for paper', 'paper-1', ['gone']);
		warn.mockRestore();
	});

	it('lists co-authors who only exist in the affiliation snapshot', async () => {
		mocks.findPaper.mockResolvedValue({
			id: 'paper-1',
			status: 'draft',
			title: 'Test manuscript',
			content: '<p>Review content</p>',
			authorAffiliations: [
				{
					userId: 'user-1',
					name: 'Ada Lovelace',
					isCorresponding: true,
					affiliations: [{ organization: 'Universidade Federal do Rio Grande do Norte' }]
				},
				{
					name: 'External Co-author',
					isCorresponding: false,
					affiliations: [{ organization: 'Instituto Metrópole Digital' }]
				}
			],
			mainAuthor: 'user-1'
		});
		const { GET } = await import('./+server');
		await GET(createEvent());
		const html = mocks.setContent.mock.calls[0][0] as string;
		expect(html).toContain('Ada Lovelace<sup>1</sup><sup>*</sup>');
		expect(html).toContain('External Co-author<sup>2</sup>');
		expect(html).toContain('Instituto Metrópole Digital');
		expect(html).toContain('* Corresponding author');
	});

	it('returns 404 for a missing paper', async () => {
		mocks.findPaper.mockResolvedValue(null);
		const { GET } = await import('./+server');
		expect((await GET(createEvent())).status).toBe(404);
		expect(mocks.pdf).not.toHaveBeenCalled();
	});

	it.each([120, 200, 320])(
		'numbers no lines beside a %ipx figure, using real Chromium',
		async (height) => {
			// An image with the requested proportions: the PDF styles images with height:auto.
			const figureSrc = `data:image/svg+xml,${encodeURIComponent(
				`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="${height}"><rect width="400" height="${height}" fill="#1d5bd0"/></svg>`
			)}`;
			mocks.findPaper.mockResolvedValue({
				id: 'paper-1',
				status: 'in review',
				title: 'Test manuscript',
				content: [
					'<p id="before">Text above the figure, the last line before it.</p>',
					`<p><img id="figure" src="${figureSrc}" width="400"></p>`,
					'<p id="caption">Figure 1. The caption continues the count.</p>',
					'<p>Text after the figure.</p>'
				].join('')
			});

			type Layout = {
				markers: Array<{ number: number; top: number }>;
				figure: { top: number; bottom: number };
				beforeTop: number;
				captionTop: number;
			};
			let layout: Layout | null = null;
			const { chromium } = await vi.importActual<typeof import('playwright')>('playwright');
			mocks.launch.mockImplementation(async (options) => {
				const browser = await chromium.launch(options);
				const newPage = browser.newPage.bind(browser);
				browser.newPage = (async (...args: Parameters<typeof newPage>) => {
					const page = await newPage(...args);
					const print = page.pdf.bind(page);
					// Read the numbered layout the moment before the page is printed.
					page.pdf = (async (...pdfArgs: Parameters<typeof print>) => {
						layout = await page.evaluate(() => {
							const figure = document.getElementById('figure')!;
							const root = figure.closest<HTMLElement>('.paper-line-numbered-root')!;
							const rootTop = root.getBoundingClientRect().top;
							const top = (element: Element) => element.getBoundingClientRect().top - rootTop;
							const fragments = (id: string) =>
								Array.from(document.getElementById(id)!.querySelectorAll('.paper-line-fragment'));
							const figureRect = figure.getBoundingClientRect();
							return {
								markers: Array.from(
									root.querySelectorAll<HTMLElement>('.paper-line-number-marker')
								).map((marker) => ({
									number: Number(marker.textContent),
									top: Number.parseFloat(marker.style.top)
								})),
								figure: { top: figureRect.top - rootTop, bottom: figureRect.bottom - rootTop },
								beforeTop: top(fragments('before').at(-1)!),
								captionTop: top(fragments('caption')[0])
							};
						});
						return print(...pdfArgs);
					}) as typeof page.pdf;
					return page;
				}) as typeof browser.newPage;
				return browser;
			});

			const { GET } = await import('./+server');
			await GET(createEvent());

			expect(layout).not.toBeNull();
			const { markers, figure, beforeTop, captionTop } = layout!;
			const numberAt = (top: number) =>
				markers.find((marker) => Math.abs(marker.top - top) <= 4)?.number;
			const besideFigure = markers.filter(
				(marker) => marker.top > figure.top && marker.top < figure.bottom
			);

			expect(figure.bottom - figure.top).toBeCloseTo(height, 0);
			expect(besideFigure).toEqual([]);
			expect(numberAt(beforeTop)).toBeDefined();
			expect(numberAt(captionTop)).toBe(numberAt(beforeTop)! + 1);
		},
		30_000
	);

	it('numbers each table row once, using real Chromium', async () => {
		mocks.findPaper.mockResolvedValue({
			id: 'paper-1',
			status: 'in review',
			title: 'Test manuscript',
			content: [
				'<p id="before">Text above the table.</p>',
				'<table id="table" style="width: 300px">',
				'<tr><th>Species</th><th>Site</th></tr>',
				'<tr><td><p>Glomus</p></td><td><p>A cell long enough to wrap onto a second line inside its own column of the table body.</p></td></tr>',
				'<tr><td>Acaulospora</td><td>Natal</td></tr>',
				'</table>',
				'<p id="after">Text below the table.</p>'
			].join('')
		});

		type Layout = {
			markers: Array<{ number: number; top: number }>;
			table: { top: number; bottom: number };
			rowTops: number[];
			wrappedRowHeight: number;
			beforeTop: number;
			afterTop: number;
		};
		let layout: Layout | null = null;
		const { chromium } = await vi.importActual<typeof import('playwright')>('playwright');
		mocks.launch.mockImplementation(async (options) => {
			const browser = await chromium.launch(options);
			const newPage = browser.newPage.bind(browser);
			browser.newPage = (async (...args: Parameters<typeof newPage>) => {
				const page = await newPage(...args);
				const print = page.pdf.bind(page);
				page.pdf = (async (...pdfArgs: Parameters<typeof print>) => {
					layout = await page.evaluate(() => {
						const table = document.getElementById('table')!;
						const root = table.closest<HTMLElement>('.paper-line-numbered-root')!;
						const rootTop = root.getBoundingClientRect().top;
						const top = (element: Element) => element.getBoundingClientRect().top - rootTop;
						const lastFragment = (id: string) =>
							Array.from(document.getElementById(id)!.querySelectorAll('.paper-line-fragment')).at(
								-1
							)!;
						const rows = Array.from(table.querySelectorAll('tr'));
						const tableRect = table.getBoundingClientRect();
						return {
							markers: Array.from(
								root.querySelectorAll<HTMLElement>('.paper-line-number-marker')
							).map((marker) => ({
								number: Number(marker.textContent),
								top: Number.parseFloat(marker.style.top)
							})),
							table: { top: tableRect.top - rootTop, bottom: tableRect.bottom - rootTop },
							rowTops: rows.map(top),
							wrappedRowHeight: rows[1].getBoundingClientRect().height,
							beforeTop: top(lastFragment('before')),
							afterTop: top(lastFragment('after'))
						};
					});
					return print(...pdfArgs);
				}) as typeof page.pdf;
				return page;
			}) as typeof browser.newPage;
			return browser;
		});

		const { GET } = await import('./+server');
		await GET(createEvent());

		expect(layout).not.toBeNull();
		const { markers, table, rowTops, wrappedRowHeight, beforeTop, afterTop } = layout!;
		const numberAt = (top: number) =>
			markers.find((marker) => Math.abs(marker.top - top) <= 4)?.number;
		const before = numberAt(beforeTop)!;
		const insideTable = markers.filter(
			(marker) => marker.top >= table.top - 1 && marker.top < table.bottom
		);

		// the long cell really wraps, and its row still gets a single number
		expect(wrappedRowHeight).toBeGreaterThan(30);
		expect(before).toBeDefined();
		expect(insideTable.map((marker) => marker.number)).toEqual([
			before + 1,
			before + 2,
			before + 3
		]);
		expect(rowTops.map(numberAt)).toEqual([before + 1, before + 2, before + 3]);
		expect(numberAt(afterTop)).toBe(before + 4);
	}, 30_000);

	it('keeps a wide six-column table inside the margin, using real Chromium', async () => {
		mocks.findPaper.mockResolvedValue({
			id: 'paper-1',
			status: 'in review',
			title: 'Test manuscript',
			content: [
				'<p id="before">Text above the table.</p>',
				'<table id="table">',
				'<tr><th>Species</th><th>Family</th><th>Accession</th><th>Site</th><th>Season</th><th>Source</th></tr>',
				'<tr><td>Rhizophagus intraradices</td><td>Glomeraceae</td><td>MK123456.1</td>',
				'<td>Parque Estadual Dunas de Natal</td><td>Rainy 2024</td>',
				'<td>https://www.ncbi.nlm.nih.gov/nuccore/MK123456.1</td></tr>',
				'<tr><td>Acaulospora scrobiculata</td><td>Acaulosporaceae</td><td>OQ987654.2</td>',
				'<td>Mossoró</td><td>Dry 2025</td><td>doi:10.1007/s00572-025-01234-5</td></tr>',
				'</table>',
				'<p id="after">Text below the table.</p>'
			].join('')
		});

		type Layout = {
			tableRight: number;
			textRight: number;
			dense: boolean;
			brokenAnywhere: string[];
			tableBroken: boolean;
			fontSize: number;
			markers: Array<{ number: number; top: number }>;
			table: { top: number; bottom: number };
			rowTops: number[];
			beforeTop: number;
		};
		let layout: Layout | null = null;
		const { chromium } = await vi.importActual<typeof import('playwright')>('playwright');
		mocks.launch.mockImplementation(async (options) => {
			const browser = await chromium.launch(options);
			const newPage = browser.newPage.bind(browser);
			browser.newPage = (async (...args: Parameters<typeof newPage>) => {
				const page = await newPage(...args);
				const print = page.pdf.bind(page);
				// Measured in print media, the layout the PDF is made from.
				page.pdf = (async (...pdfArgs: Parameters<typeof print>) => {
					layout = await page.evaluate(() => {
						const table = document.getElementById('table') as HTMLTableElement;
						const root = table.closest<HTMLElement>('.paper-line-numbered-root')!;
						const rootTop = root.getBoundingClientRect().top;
						const top = (element: Element) => element.getBoundingClientRect().top - rootTop;
						const text = document.getElementById('before')!;
						const tableRect = table.getBoundingClientRect();
						return {
							tableRight: tableRect.right,
							textRight: text.getBoundingClientRect().right,
							dense: table.classList.contains('paper-table-dense'),
							brokenAnywhere: Array.from(table.querySelectorAll('.paper-cell-break')).map(
								(cell) => cell.textContent ?? ''
							),
							tableBroken: table.classList.contains('paper-table-break'),
							fontSize: Number.parseFloat(getComputedStyle(table).fontSize),
							markers: Array.from(
								root.querySelectorAll<HTMLElement>('.paper-line-number-marker')
							).map((marker) => ({
								number: Number(marker.textContent),
								top: Number.parseFloat(marker.style.top)
							})),
							table: { top: tableRect.top - rootTop, bottom: tableRect.bottom - rootTop },
							rowTops: Array.from(table.rows).map(top),
							beforeTop: top(text.querySelector('.paper-line-fragment')!)
						};
					});
					return print(...pdfArgs);
				}) as typeof page.pdf;
				return page;
			}) as typeof browser.newPage;
			return browser;
		});

		const { GET } = await import('./+server');
		await GET(createEvent());

		expect(layout).not.toBeNull();
		const {
			tableRight,
			textRight,
			dense,
			brokenAnywhere,
			tableBroken,
			fontSize,
			markers,
			table,
			rowTops,
			beforeTop
		} = layout!;
		const numberAt = (top: number) =>
			markers.find((marker) => Math.abs(marker.top - top) <= 4)?.number;
		const before = numberAt(beforeTop)!;

		expect(tableRight).toBeLessThanOrEqual(textRight + 1);
		expect(dense).toBe(true);
		// only the URL and the DOI may break mid-word; species and family names stay whole
		expect(brokenAnywhere).toEqual([
			'https://www.ncbi.nlm.nih.gov/nuccore/MK123456.1',
			'doi:10.1007/s00572-025-01234-5'
		]);
		expect(tableBroken).toBe(false);
		expect(fontSize).toBeLessThan(12);
		expect(
			markers
				.filter((marker) => marker.top >= table.top - 1 && marker.top < table.bottom)
				.map((marker) => marker.number)
		).toEqual([before + 1, before + 2, before + 3]);
		expect(rowTops.map(numberAt)).toEqual([before + 1, before + 2, before + 3]);
	}, 30_000);

	it('renders a valid PDF using real Chromium', async () => {
		const { chromium } = await vi.importActual<typeof import('playwright')>('playwright');
		mocks.launch.mockImplementation((options) => chromium.launch(options));
		const { GET } = await import('./+server');
		const response = await GET(createEvent());
		const pdf = Buffer.from(await response.arrayBuffer());
		expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
		expect(pdf.length).toBeGreaterThan(1000);
		expect(mocks.updatePaper).not.toHaveBeenCalled();
	}, 30_000);
});
