import type { RequestHandler } from '@sveltejs/kit';
import { GridFSBucket } from 'mongodb';
import { fsFiles } from '$lib/db/fs';
import { db } from '$lib/db/mongo';
import {
	buildStandardPdfFilename,
	getPaperSequenceNumber,
	getPaperYear
} from '$lib/utils/pdfFilename';
import { PAPER_ACCESS_FIELDS, canViewPaper, isPlatformAdmin } from '$lib/server/papers/paperAccess';

const bucket = new GridFSBucket(db);

type PaperRecord = {
	id?: string;
	_id?: string;
	createdAt?: unknown;
	status?: string;
	hubId?: string | Record<string, unknown> | null;
	correspondingAuthor?: string | Record<string, unknown> | null;
	mainAuthor?: string | Record<string, unknown> | null;
};

type UserRecord = {
	id?: string;
	_id?: string;
	lastName?: string;
};

type HubRecord = {
	id?: string;
	_id?: string;
	title?: string;
};

const papers = db.collection<PaperRecord>('papers');
const users = db.collection<UserRecord>('users');
const hubs = db.collection<HubRecord>('hubs');

function getReferenceId(value: unknown): string | null {
	if (!value) {
		return null;
	}

	if (typeof value === 'string') {
		const trimmed = value.trim();
		return trimmed || null;
	}

	if (typeof value === 'object') {
		const record = value as Record<string, unknown>;
		const candidate = record.id ?? record._id;
		return candidate ? String(candidate) : null;
	}

	return null;
}

function getStandalonePaperQuery() {
	return {
		$or: [{ hubId: { $exists: false } }, { hubId: null }, { hubId: '' }],
		status: 'published'
	};
}

function sanitizeHeaderFilename(filename: string): string {
	return filename.replace(/["\r\n]/g, '');
}

async function resolveDownloadFilename(pdfId: string, fallbackFilename: string): Promise<string> {
	const paper = (await papers.findOne(
		{ pdfUrl: pdfId },
		{
			projection: {
				_id: 1,
				id: 1,
				createdAt: 1,
				hubId: 1,
				correspondingAuthor: 1,
				mainAuthor: 1
			}
		}
	)) as PaperRecord | null;

	if (!paper) {
		return fallbackFilename;
	}

	const hubId = getReferenceId(paper.hubId);
	const authorId = getReferenceId(paper.correspondingAuthor) ?? getReferenceId(paper.mainAuthor);
	const targetYear = getPaperYear(paper.createdAt);

	const [author, hub, siblingPapers] = await Promise.all([
		authorId
			? users.findOne(
					{ $or: [{ id: authorId }, { _id: authorId }] },
					{ projection: { lastName: 1 } }
				)
			: null,
		hubId
			? hubs.findOne({ $or: [{ id: hubId }, { _id: hubId }] }, { projection: { title: 1 } })
			: null,
		papers
			.find(hubId ? { hubId, status: 'published' } : getStandalonePaperQuery(), {
				projection: { _id: 1, id: 1, createdAt: 1 }
			})
			.toArray()
	]);

	const sequenceNumber = getPaperSequenceNumber(
		siblingPapers as Array<{ id?: unknown; _id?: unknown; createdAt?: unknown }>,
		paper,
		targetYear
	);

	return buildStandardPdfFilename({
		authorLastName: author?.lastName ? String(author.lastName) : null,
		journalTitle: hub?.title ? String(hub.title) : 'SciLedger',
		sequenceNumber,
		year: targetYear
	});
}

type FileAccess = { allowed: true; isPublic: boolean } | { allowed: false; status: 401 | 404 };

/**
 * A stored file is served here only as the PDF of a paper the requester can
 * see (published papers are public). Files that are no paper's PDF (review
 * attachments, supplementary material, loose uploads) have routes of their
 * own and are hidden from everyone but platform admins.
 */
async function resolveFileAccess(fileId: string, user: unknown): Promise<FileAccess> {
	const owners = await papers
		.find({ pdfUrl: fileId }, { projection: PAPER_ACCESS_FIELDS })
		.toArray();

	if (owners.length === 0) {
		return user && (await isPlatformAdmin(user))
			? { allowed: true, isPublic: false }
			: { allowed: false, status: 404 };
	}

	let anyAllowed = false;
	for (const paper of owners) {
		const access = await canViewPaper(user, paper);
		if (access.reason === 'published') return { allowed: true, isPublic: true };
		if (access.allowed) anyAllowed = true;
	}
	if (anyAllowed) return { allowed: true, isPublic: false };

	// Do not reveal whether an unpublished PDF exists to someone who cannot see it.
	return { allowed: false, status: user ? 404 : 401 };
}

export const GET: RequestHandler = async ({ params, locals }) => {
	const { id } = params;
	if (!id) {
		return new Response('PDF id is required', { status: 400 });
	}

	try {
		const file = await fsFiles.findOne({ 'metadata.id': id });

		if (!file) {
			return new Response('File not found', { status: 404 });
		}

		const access = await resolveFileAccess(id, locals.user);
		if (!access.allowed) {
			return new Response(access.status === 401 ? 'Sign in to view this PDF' : 'File not found', {
				status: access.status
			});
		}

		const originalFilename = String(file.filename || 'document.pdf');
		let downloadFilename = originalFilename;

		try {
			downloadFilename = await resolveDownloadFilename(id, originalFilename);
		} catch (filenameError) {
			console.error('Error building the standardized PDF filename:', filenameError);
		}

		const safeFilename = sanitizeHeaderFilename(downloadFilename);
		const downloadStream = bucket.openDownloadStream(file._id);

		return new Response(downloadStream as unknown as ReadableStream, {
			headers: {
				'Content-Type': file.contentType || 'application/pdf',
				'Content-Disposition': `inline; filename="${safeFilename}"; filename*=UTF-8''${encodeURIComponent(safeFilename)}`,
				// Unpublished manuscripts must not be kept by shared caches.
				...(access.isPublic ? {} : { 'Cache-Control': 'private, no-store' })
			}
		});
	} catch (error) {
		console.error('Error retrieving the file:', error);
		return new Response('Failed to retrieve the file', { status: 500 });
	}
};
