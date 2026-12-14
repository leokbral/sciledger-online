import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	paper: null as any,
	storedFile: null as any,
	canViewPaper: vi.fn(),
	launch: vi.fn()
}));

vi.mock('$lib/db/mongo', () => ({
	db: {
		collection: (name: string) =>
			name === 'papers'
				? { findOne: vi.fn(async () => mocks.paper), updateOne: vi.fn() }
				: { findOne: vi.fn(async () => null) }
	}
}));
vi.mock('$lib/db/fs', () => ({ fsFiles: { findOne: vi.fn(async () => mocks.storedFile) } }));
vi.mock('mongodb', async (importOriginal) => ({
	...(await importOriginal<typeof import('mongodb')>()),
	GridFSBucket: class {
		openUploadStream = vi.fn();
	}
}));
vi.mock('$lib/server/authorization/superAdmin', () => ({ requireSuperAdmin: vi.fn() }));
vi.mock('$lib/server/authorization/adminAudit', () => ({ recordAdminAuditEvent: vi.fn() }));
vi.mock('playwright', () => ({ chromium: { launch: mocks.launch } }));
vi.mock('$lib/server/papers/paperAccess', () => ({
	PAPER_ACCESS_FIELDS: {},
	canViewPaper: mocks.canViewPaper
}));

import { POST } from './+server';

function post(user: unknown) {
	return POST({
		params: { paperId: 'paper-1' },
		locals: { user },
		request: new Request('http://localhost/api/pdfs/generate/paper-1', {
			method: 'POST',
			body: JSON.stringify({ force: false })
		})
	} as any);
}

beforeEach(() => {
	vi.clearAllMocks();
	mocks.paper = { id: 'paper-1', status: 'in review', pdfUrl: 'pdf-1' };
	mocks.storedFile = { _id: 'file-1' };
	mocks.canViewPaper.mockResolvedValue({ allowed: true, reason: 'reviewer' });
});

describe('POST /api/pdfs/generate/[paperId]', () => {
	it('requires a signed-in user', async () => {
		const response = await post(null);

		expect(response.status).toBe(401);
		expect(mocks.canViewPaper).not.toHaveBeenCalled();
		expect(mocks.launch).not.toHaveBeenCalled();
	});

	it('refuses users who cannot see the paper, without generating anything', async () => {
		mocks.canViewPaper.mockResolvedValue({ allowed: false, reason: 'no_access' });

		const response = await post({ id: 'stranger' });

		expect(response.status).toBe(403);
		expect(mocks.launch).not.toHaveBeenCalled();
	});

	it('returns 404 for an unknown paper', async () => {
		mocks.paper = null;

		expect((await post({ id: 'reviewer-1' })).status).toBe(404);
	});

	it('lets someone who can see the paper get its PDF', async () => {
		const response = await post({ id: 'reviewer-1' });

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ pdfId: 'pdf-1', reused: true });
		expect(mocks.canViewPaper).toHaveBeenCalledWith({ id: 'reviewer-1' }, mocks.paper);
	});
});
