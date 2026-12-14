import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	file: null as any,
	owners: [] as any[],
	canViewPaper: vi.fn(),
	isPlatformAdmin: vi.fn(),
	openDownloadStream: vi.fn(() => 'PDF_STREAM')
}));

vi.mock('$lib/db/mongo', () => ({
	db: {
		collection: (name: string) =>
			name === 'papers'
				? {
						find: () => ({ toArray: async () => mocks.owners }),
						findOne: vi.fn(async () => null)
					}
				: { findOne: vi.fn(async () => null) }
	}
}));
vi.mock('$lib/db/fs', () => ({ fsFiles: { findOne: vi.fn(async () => mocks.file) } }));
vi.mock('mongodb', async (importOriginal) => ({
	...(await importOriginal<typeof import('mongodb')>()),
	GridFSBucket: class {
		openDownloadStream = mocks.openDownloadStream;
	}
}));
vi.mock('$lib/server/papers/paperAccess', () => ({
	PAPER_ACCESS_FIELDS: {},
	canViewPaper: mocks.canViewPaper,
	isPlatformAdmin: mocks.isPlatformAdmin
}));

import { GET } from './+server';

function get(user: unknown = null, id = 'pdf-1') {
	return GET({ params: { id }, locals: { user } } as any);
}

beforeEach(() => {
	vi.clearAllMocks();
	mocks.file = { _id: 'file-1', filename: 'paper.pdf', contentType: 'application/pdf' };
	mocks.owners = [{ id: 'paper-1', status: 'in review' }];
	mocks.canViewPaper.mockResolvedValue({ allowed: false, reason: 'no_access' });
	mocks.isPlatformAdmin.mockResolvedValue(false);
});

describe('GET /api/pdfs/[id]', () => {
	it('serves the PDF of a published paper to anyone', async () => {
		mocks.owners = [{ id: 'paper-1', status: 'published' }];
		mocks.canViewPaper.mockResolvedValue({ allowed: true, reason: 'published' });

		const response = await get(null);

		expect(response.status).toBe(200);
		expect(response.headers.get('Cache-Control')).toBeNull();
		expect(mocks.openDownloadStream).toHaveBeenCalledWith('file-1');
	});

	it('asks anonymous visitors to sign in for an unpublished paper', async () => {
		mocks.canViewPaper.mockResolvedValue({ allowed: false, reason: 'not_signed_in' });

		const response = await get(null);

		expect(response.status).toBe(401);
		expect(mocks.openDownloadStream).not.toHaveBeenCalled();
	});

	it('hides an unpublished PDF from users who cannot see the paper', async () => {
		const response = await get({ id: 'stranger' });

		expect(response.status).toBe(404);
		expect(mocks.openDownloadStream).not.toHaveBeenCalled();
	});

	it('serves an unpublished PDF privately to someone who can see the paper', async () => {
		mocks.canViewPaper.mockResolvedValue({ allowed: true, reason: 'reviewer' });

		const response = await get({ id: 'reviewer-1' });

		expect(response.status).toBe(200);
		expect(response.headers.get('Cache-Control')).toBe('private, no-store');
	});

	it('allows the PDF when any paper using it is visible', async () => {
		mocks.owners = [
			{ id: 'paper-hidden', status: 'in review' },
			{ id: 'paper-mine', status: 'draft' }
		];
		mocks.canViewPaper
			.mockResolvedValueOnce({ allowed: false, reason: 'no_access' })
			.mockResolvedValueOnce({ allowed: true, reason: 'author' });

		expect((await get({ id: 'author-1' })).status).toBe(200);
	});

	it('hides files that are no paper PDF, except from platform admins', async () => {
		mocks.owners = [];

		expect((await get({ id: 'reviewer-1' })).status).toBe(404);
		expect((await get(null)).status).toBe(404);

		mocks.isPlatformAdmin.mockResolvedValue(true);
		expect((await get({ id: 'admin-1' })).status).toBe(200);
	});

	it('returns 404 for an unknown file', async () => {
		mocks.file = null;

		expect((await get({ id: 'reviewer-1' })).status).toBe(404);
		expect(mocks.canViewPaper).not.toHaveBeenCalled();
	});
});
