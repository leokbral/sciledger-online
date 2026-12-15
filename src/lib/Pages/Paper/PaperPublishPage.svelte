<script lang="ts">
	import SafeHtml from '$lib/components/SafeHtml/SafeHtml.svelte';
	import PaperSubmissionGuide from '$lib/components/Paper/PaperSubmissionGuide.svelte';
	import SubmissionDestination from '$lib/components/Paper/SubmissionDestination.svelte';
	import type { SubmissionHub } from '$lib/types/SubmissionHub';
	import { TagsInput, FileUpload } from '@skeletonlabs/skeleton-svelte';
	import type { User } from '$lib/types/User';
	import { writable } from 'svelte/store';
	import type { PaperPublishStoreData, SupplementaryFile } from '$lib/types/PaperPublishStoreData';
	import { page } from '$app/state';
	import Autocomplete from '$lib/components/Autocomplete.svelte';

	import IconDropzone from '@lucide/svelte/icons/image-plus';
	import IconFile from '@lucide/svelte/icons/paperclip';
	import IconRemove from '@lucide/svelte/icons/circle-x';
	import { onMount, tick } from 'svelte';
	import OrcidProfile from '$lib/components/OrcidProfile/OrcidProfile.svelte';
	import { getSubAreasForArea, getAllAreaNames } from '$lib/constants/scopusAreas';
	import {
		MAIN_PAPER_FILE_LIMIT_LABEL,
		SUPPLEMENTARY_FILES_MAX_TOTAL_BYTES,
		SUPPLEMENTARY_FILES_TOTAL_LIMIT_LABEL,
		formatUploadBytes
	} from '$lib/constants/paperUploadLimits';
	import {
		getSupplementaryFilesTotal,
		normalizePaperCoverIds,
		validateMainPaperFileSize,
		validateSupplementaryFilesTotal
	} from '$lib/utils/paperFileValidation';
	import {
		authorSnapshotMatchesReference,
		formatAffiliationDisplayName,
		normalizeAffiliationSnapshot,
		normalizeAuthorSnapshot,
		validateCorrespondingAuthorSelection,
		collectReusableAffiliations,
		affiliationDedupeKey,
		MAX_AFFILIATIONS_PER_AUTHOR,
		MAX_CORRESPONDING_AUTHORS,
		type PaperAuthorAffiliationSnapshot,
		type PaperAuthorSnapshot
	} from '$lib/utils/paperAuthorAffiliations';
	// Add these new variables
	let docxPreview = $state();
	let docxFile: File | null = $state(null);
	let mainDocumentUploadState = $state<
		| 'idle'
		| 'selected'
		| 'uploading'
		| 'converting'
		| 'extracting'
		| 'processing_images'
		| 'updating_preview'
		| 'success'
		| 'error'
	>('idle');
	let mainDocumentStatusMessage = $state('');
	let mainDocumentError = $state('');
	let mainDocumentWarning = $state('');
	let activeDocxProcessingToken = 0;

	// ORCID search variables
	let orcidId = $state('');
	let orcidProfile = $state(null);
	let isSearchingOrcid = $state(false);
	let orcidError = $state('');
	let isAddingOrcidUser = $state(false);
	let selectedOrcidProfile = $state(false);

	// Submission confirmation modal
	let showSubmitModal = $state(false);
	let confirmInformationAccurate = $state(false);
	let confirmPoliciesAgreed = $state(false);
	let isSavingPaper = $state(false);

	interface Props {
		authorsOptions: any;
		author: User;
		inicialValue?: PaperPublishStoreData;
		savePaper: (paper: PaperPublishStoreData) => void | Promise<void>;
		/** Affiliations this user already used on their other papers, offered for reuse. */
		knownAffiliations?: PaperAuthorAffiliationSnapshot[];
		submissionHub?: SubmissionHub | null;
	}

	interface AuthorAffiliationForm extends PaperAuthorSnapshot {
		department: string;
		affiliation: string;
		affiliations: PaperAuthorAffiliationSnapshot[];
		isCorresponding: boolean;
	}

	let {
		authorsOptions = $bindable(),
		author,
		knownAffiliations = [],
		submissionHub,
		inicialValue = {
			title: '',
			authors: [],
			mainAuthor: null,
			abstract: '', //{ time: Date.now(), blocks: [] },
			coAuthors: [], //{ time: Date.now(), blocks: [] },
			authorAffiliations: [],
			id: '', // ID único gerado para o paper
			correspondingAuthor: author, // Autor correspondente como UUID
			reviewers: [], // Lista de revisores como UUIDs
			keywords: [],
			content: '',
			pdfUrl: '',
			paperPictures: [], // Alterado de articlePictures para paperPictures
			supplementaryMaterials: [],
			supplementaryFiles: [],
			citations: [], // Lista de citações como UUIDs
			likes: [], // Lista de usuários que curtiram como UUIDs
			comments: [], // Lista de comentários como UUIDs
			tags: [],
			status: 'draft',
			price: 0,
			score: 0,
			submittedBy: author,
			peer_review: {
				reviewType: 'open',
				assignedReviewers: [],
				responses: [],
				reviews: [],
				averageScore: 0,
				reviewCount: 0,
				reviewStatus: 'completed'
			},
			_id: ''
		},
		savePaper
	}: Props = $props();

	/**
	 * The author catalogue with a `label` the Autocomplete can show.
	 *
	 * Derived, never written back. Reassigning the `$bindable` prop here (and in
	 * the ORCID handler) mutated a parent's state from a child at init time,
	 * which Svelte 5 flags as `state_unsafe_mutation` and which, under the Vite
	 * dev server, can escalate into a full page reload -- taking every unsaved
	 * author, affiliation and extracted metadata value with it. That is the
	 * "unexpected refresh" this page was losing data to.
	 */
	let authorCatalogue = $derived(
		(authorsOptions ?? []).map((a: User) => ({ ...a, label: a.username }))
	);

	export const store = writable<PaperPublishStoreData>(inicialValue);

	// Scopus classification variables - now supporting multiple classifications
	interface ScopusClassification {
		area: string;
		subArea: string;
	}

	let scopusClassifications = $state<ScopusClassification[]>(
		inicialValue.scopusArea && inicialValue.scopusSubArea
			? [{ area: inicialValue.scopusArea, subArea: inicialValue.scopusSubArea }]
			: []
	);

	// Temporary variables for adding new classification
	let newScopusArea = $state('');
	let newScopusSubArea = $state('');

	// Derive sub-areas based on selected area
	let availableScopusSubAreas = $derived(newScopusArea ? getSubAreasForArea(newScopusArea) : []);

	// Handler to update available sub-areas when area changes
	function handleScopusAreaChange() {
		// Reset sub-area when area changes
		if (newScopusArea) {
			const subAreas = getSubAreasForArea(newScopusArea);
			if (!subAreas.find((sub) => sub.name === newScopusSubArea)) {
				newScopusSubArea = '';
			}
		} else {
			newScopusSubArea = '';
		}
	}

	// Add new classification
	function addScopusClassification() {
		if (newScopusArea && newScopusSubArea) {
			// Check if this combination already exists
			const exists = scopusClassifications.some(
				(c) => c.area === newScopusArea && c.subArea === newScopusSubArea
			);

			if (!exists) {
				scopusClassifications = [
					...scopusClassifications,
					{ area: newScopusArea, subArea: newScopusSubArea }
				];

				// Update store (keep backward compatibility by storing first classification)
				if (scopusClassifications.length > 0) {
					$store.scopusArea = scopusClassifications[0].area;
					$store.scopusSubArea = scopusClassifications[0].subArea;
				}

				// Store all classifications (if your data model supports it)
				$store.scopusClassifications = scopusClassifications;

				// Reset form
				newScopusArea = '';
				newScopusSubArea = '';
			} else {
				alert('This classification has already been added.');
			}
		}
	}

	// Remove classification
	function removeScopusClassification(index: number) {
		scopusClassifications = scopusClassifications.filter((_, i) => i !== index);

		// Update store
		if (scopusClassifications.length > 0) {
			$store.scopusArea = scopusClassifications[0].area;
			$store.scopusSubArea = scopusClassifications[0].subArea;
		} else {
			$store.scopusArea = '';
			$store.scopusSubArea = '';
		}

		$store.scopusClassifications = scopusClassifications;
	}

	// ========== Material Suplementar - Arquivos ========== //
	interface SupplementaryFileUpload {
		id?: string;
		file?: File;
		title: string;
		description?: string;
		previewUrl?: string;
		fileId?: string;
		filename?: string;
		fileSize?: number;
		mimeType?: string;
		isUploading?: boolean;
		uploadError?: string;
	}

	const MAX_TOTAL_SIZE = SUPPLEMENTARY_FILES_MAX_TOTAL_BYTES;

	let supplementaryFiles = $state<SupplementaryFileUpload[]>(
		inicialValue.supplementaryFiles ? [...inicialValue.supplementaryFiles] : []
	);

	let pendingSupplementaryFiles = $state<SupplementaryFileUpload[]>([]);

	/** Keeps only uploaded files, in the shape the paper stores (no client-only fields). */
	function toStoredSupplementaryFiles(files: SupplementaryFileUpload[]): SupplementaryFile[] {
		return files
			.filter((file) => Boolean(file.id && file.fileId && file.filename))
			.map((file) => ({
				id: file.id as string,
				fileId: file.fileId as string,
				filename: file.filename as string,
				title: file.title,
				description: file.description,
				fileSize: file.fileSize ?? 0,
				mimeType: file.mimeType ?? ''
			}));
	}
	let supplementaryUploadError = $state('');
	let isUploadingSupplementaryFiles = $state(false);

	// Calculate current total size of uploaded files
	const getCurrentUsedSize = () => {
		return getSupplementaryFilesTotal([...supplementaryFiles, ...pendingSupplementaryFiles]);
	};

	const getAvailableSpace = () => {
		return Math.max(0, MAX_TOTAL_SIZE - getCurrentUsedSize());
	};

	const getFormattedSize = (bytes: number) => {
		return formatUploadBytes(bytes);
	};

	function getTitleFromFilename(filename: string): string {
		const lastDotIndex = filename.lastIndexOf('.');
		if (lastDotIndex <= 0) return filename;
		return filename.substring(0, lastDotIndex);
	}

	function handleSupplementaryFileInputChange(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const files = Array.from(input.files || []);
		if (files.length === 0) return;

		const validFiles: SupplementaryFileUpload[] = [];
		let oversizedCount = 0;
		let projectedTotalSize = getCurrentUsedSize();

		for (const file of files) {
			if (projectedTotalSize + file.size > MAX_TOTAL_SIZE) {
				oversizedCount += 1;
				continue;
			}

			projectedTotalSize += file.size;
			validFiles.push({
				id: crypto.randomUUID(),
				file,
				title: getTitleFromFilename(file.name),
				description: '',
				filename: file.name,
				fileSize: file.size,
				mimeType: file.type || 'application/octet-stream'
			});
		}

		if (validFiles.length > 0) {
			pendingSupplementaryFiles = [...pendingSupplementaryFiles, ...validFiles];
			supplementaryUploadError = '';
		}

		if (oversizedCount > 0) {
			supplementaryUploadError = `Os arquivos suplementares excedem o limite total de ${SUPPLEMENTARY_FILES_TOTAL_LIMIT_LABEL}.`;
		}

		// Allow selecting the same file again if needed
		input.value = '';
	}

	function removePendingSupplementaryFile(index: number) {
		pendingSupplementaryFiles = pendingSupplementaryFiles.filter((_, i) => i !== index);
	}

	async function uploadPendingSupplementaryFiles() {
		if (pendingSupplementaryFiles.length === 0) {
			supplementaryUploadError = 'Please select at least one file.';
			return;
		}

		isUploadingSupplementaryFiles = true;
		supplementaryUploadError = '';
		const uploadedItems: SupplementaryFileUpload[] = [];

		try {
			const totalValidation = validateSupplementaryFilesTotal([
				...supplementaryFiles,
				...pendingSupplementaryFiles
			]);
			if (!totalValidation.ok) {
				throw new Error(totalValidation.message);
			}

			for (const pendingFile of pendingSupplementaryFiles) {
				if (!pendingFile.file) continue;

				const formData = new FormData();
				formData.append('file', pendingFile.file);
				formData.append('paperId', inicialValue.id || '');
				formData.append('uploadedBy', author?.id || '');

				const response = await fetch('/api/supplementary-materials/upload', {
					method: 'POST',
					body: formData
				});

				if (!response.ok) {
					let errorMessage = 'Upload failed';

					// Handle different error status codes
					if (response.status === 413) {
						errorMessage = `File or total size exceeds the ${SUPPLEMENTARY_FILES_TOTAL_LIMIT_LABEL} limit`;
					}

					// Try to parse error response as JSON
					try {
						const errorData = await response.json();
						errorMessage = errorData.message || errorMessage;
					} catch {
						// If not JSON, use the status text or default message
						errorMessage = `${response.status}: ${response.statusText || errorMessage}`;
					}

					throw new Error(`${pendingFile.filename}: ${errorMessage}`);
				}

				const uploadedData = await response.json();

				uploadedItems.push({
					id: uploadedData.id || crypto.randomUUID(),
					fileId: uploadedData.fileId,
					filename: uploadedData.filename,
					fileSize: uploadedData.fileSize,
					mimeType: uploadedData.mimeType,
					title: pendingFile.title || getTitleFromFilename(uploadedData.filename),
					description: pendingFile.description
				});
			}

			supplementaryFiles = [...supplementaryFiles, ...uploadedItems];
			$store.supplementaryFiles = toStoredSupplementaryFiles(supplementaryFiles);
			pendingSupplementaryFiles = [];
		} catch (error) {
			supplementaryUploadError = (error as Error).message;
		} finally {
			isUploadingSupplementaryFiles = false;
		}
	}

	function removeSupplementaryFile(index: number) {
		supplementaryFiles = supplementaryFiles.filter((_, i) => i !== index);
		$store.supplementaryFiles = toStoredSupplementaryFiles(supplementaryFiles);
	}

	function getUsernameForAuthorValue(value: any): string {
		if (!value) return '';
		if (typeof value === 'object' && value.username) return String(value.username);

		const id = typeof value === 'string' ? value : value.id || value._id;
		const matchedAuthor = authorCatalogue.find(
			(option: User) => option.id === id || option._id === id
		);
		return matchedAuthor?.username || '';
	}

	function getInitialAuthorUsernames(): string[] {
		const authorsFromPaper =
			inicialValue.authors?.length > 0
				? inicialValue.authors
				: [inicialValue.mainAuthor, ...(inicialValue.coAuthors || [])].filter(Boolean);
		const usernames = authorsFromPaper
			.map((item) => getUsernameForAuthorValue(item))
			.filter(Boolean);

		if (usernames.length > 0) return [...new Set(usernames)];
		return author?.username ? [author.username] : [];
	}

	let inputAuthor = $state('');
	let inputAuthorList = $state(getInitialAuthorUsernames());
	let content = $state(inicialValue.content || '');

	// Title, abstract and keywords are derived from the uploaded document (DTH extraction)
	// and are shown read-only; they only change when the main document is re-uploaded.
	let titleDisplayHtml = $derived(($store.title || '').trim());
	let abstractDisplayHtml = $derived(($store.abstract || '').trim());
	let keywordDisplayList = $derived($store.keywords ?? []);
	let authorAffiliations = $state<Record<string, AuthorAffiliationForm>>({});

	/**
	 * Co-authors named here who have no SciLedger account yet.
	 *
	 * They cannot go in `inputAuthorList`, which holds usernames of real
	 * accounts. Adding one used to CREATE an account and MAIL the person
	 * immediately, from this unsaved form -- so abandoning the draft still left
	 * an account behind and a stranger contacted, with no undo. Now they ride
	 * along with the submission and the server contacts them only after the
	 * draft is persisted.
	 */
	interface PendingAuthorForm {
		id: string;
		email: string;
		firstName: string;
		lastName: string;
		orcid: string;
		inviteSentAt?: string | null;
	}

	function getInitialPendingAuthors(): PendingAuthorForm[] {
		const stored = (inicialValue as any).pendingAuthorInvitations;
		if (!Array.isArray(stored)) return [];

		return stored
			.filter((entry: any) => typeof entry?.email === 'string' && entry.email.trim())
			.map((entry: any) => ({
				id: String(entry.id ?? createAffiliationId()),
				email: String(entry.email).trim(),
				firstName: String(entry.firstName ?? ''),
				lastName: String(entry.lastName ?? ''),
				orcid: String(entry.orcid ?? ''),
				inviteSentAt: entry.inviteSentAt ?? null
			}));
	}

	let pendingAuthors = $state<PendingAuthorForm[]>(getInitialPendingAuthors());

	function pendingAuthorDisplayName(entry: PendingAuthorForm) {
		return `${entry.firstName} ${entry.lastName}`.trim() || entry.email;
	}

	function isEmailAlreadySelected(email: string) {
		const normalized = email.trim().toLowerCase();
		if (!normalized) return false;

		if (pendingAuthors.some((entry) => entry.email.toLowerCase() === normalized)) return true;

		return inputAuthorList.some((username) => {
			const existing = getAuthorByUsername(username);
			return String(existing?.email ?? '').toLowerCase() === normalized;
		});
	}

	function addPendingAuthor(entry: Omit<PendingAuthorForm, 'id'>) {
		pendingAuthors = [...pendingAuthors, { ...entry, id: createAffiliationId() }];
	}

	/**
	 * Author order, and how it is reordered.
	 *
	 * `inputAuthorList` IS the order: position 0 becomes `mainAuthor` on save and
	 * the rest become `coAuthors`, which is how the paper, the authors section and
	 * the generated PDF all read it. There is no separate order field, so moving an
	 * entry in this array is the whole operation.
	 *
	 * Affiliations and the corresponding-author flag live in `authorAffiliations`,
	 * keyed by username, so they are untouched by a reorder by construction -- the
	 * record is not indexed by position. The same holds for the uploaded document,
	 * the extracted metadata and the preview: none of them is derived from author
	 * order, and nothing here writes to them.
	 */
	function moveAuthor(from: number, to: number) {
		if (from === to) return;
		if (from < 0 || from >= inputAuthorList.length) return;
		if (to < 0 || to >= inputAuthorList.length) return;

		const next = [...inputAuthorList];
		const [moved] = next.splice(from, 1);
		next.splice(to, 0, moved);
		inputAuthorList = next;
	}

	let draggingAuthorIndex = $state<number | null>(null);
	let dropTargetIndex = $state<number | null>(null);

	function onAuthorDragStart(index: number) {
		draggingAuthorIndex = index;
	}

	function onAuthorDrop(index: number) {
		if (draggingAuthorIndex !== null) {
			moveAuthor(draggingAuthorIndex, index);
		}
		draggingAuthorIndex = null;
	}

	/**
	 * Removes an author from the list.
	 *
	 * The TagsInput's own chips (which carried its delete button) are hidden,
	 * so this list is the only place an author can be taken out. Removing by
	 * username keeps `authorAffiliations` in step: it is keyed by username, and
	 * `syncAuthorAffiliationsForUsernames` drops whatever is no longer listed.
	 */
	function removeAuthor(index: number) {
		if (index < 0 || index >= inputAuthorList.length) return;

		inputAuthorList = inputAuthorList.filter((_, position) => position !== index);
		syncAuthorAffiliationsForUsernames(inputAuthorList);
	}

	function removePendingAuthor(id: string) {
		pendingAuthors = pendingAuthors.filter((entry) => entry.id !== id);
	}
	// let inputComponent: TagsInput = $state();

	function createAffiliationId() {
		return globalThis.crypto?.randomUUID?.() ?? `affiliation-${Date.now()}-${Math.random()}`;
	}

	function createEmptyAffiliation(): PaperAuthorAffiliationSnapshot {
		return {
			id: createAffiliationId(),
			organization: '',
			department: '',
			roleTitle: '',
			city: '',
			region: '',
			country: '',
			rorId: '',
			displayName: ''
		};
	}

	function normalizeAffiliationForm(
		affiliation: unknown,
		fallbackId?: string
	): PaperAuthorAffiliationSnapshot {
		return (
			normalizeAffiliationSnapshot(affiliation, fallbackId) ?? {
				...createEmptyAffiliation(),
				id: fallbackId || createAffiliationId()
			}
		);
	}

	function buildLegacyAffiliation(selectedAuthor?: User): PaperAuthorAffiliationSnapshot[] {
		const profileAffiliation = normalizeAffiliationSnapshot(
			{
				id: 'profile-affiliation',
				department: selectedAuthor?.position,
				organization: selectedAuthor?.institution,
				displayName: formatAffiliationDisplayName({
					department: selectedAuthor?.position,
					organization: selectedAuthor?.institution
				})
			},
			'profile-affiliation'
		);

		return profileAffiliation ? [profileAffiliation] : [];
	}

	function getAuthorOrcidAffiliations(selectedAuthor?: User): PaperAuthorAffiliationSnapshot[] {
		const authorRecord = selectedAuthor as User & { affiliations?: unknown[] };
		if (!Array.isArray(authorRecord?.affiliations)) return [];

		return authorRecord.affiliations
			.map((affiliation, index) =>
				normalizeAffiliationSnapshot(affiliation, `orcid-affiliation-${index + 1}`)
			)
			.filter((affiliation): affiliation is PaperAuthorAffiliationSnapshot => Boolean(affiliation));
	}

	function getAuthorReferenceByUsername(username: string): User | string | null {
		const selectedAuthor = getAuthorByUsername(username);
		return selectedAuthor || authorAffiliations[username]?.userId || null;
	}

	function normalizeAffiliationEntry(entry: AuthorAffiliationForm): AuthorAffiliationForm {
		const normalized = normalizeAuthorSnapshot(entry);
		const affiliations = (normalized?.affiliations ?? entry.affiliations ?? [])
			.map((affiliation, index) =>
				normalizeAffiliationForm(affiliation, affiliation.id || `affiliation-${index + 1}`)
			)
			.filter((affiliation) => {
				return Boolean(
					affiliation.organization ||
						affiliation.department ||
						affiliation.roleTitle ||
						affiliation.city ||
						affiliation.region ||
						affiliation.country ||
						affiliation.rorId ||
						affiliation.displayName
				);
			});
		const firstAffiliation = affiliations[0];

		return {
			...entry,
			name: (normalized?.name || entry.name || entry.username || '').trim(),
			email: normalized?.email || entry.email || '',
			orcid: normalized?.orcid || entry.orcid || '',
			department: firstAffiliation?.department || normalized?.department || '',
			affiliation:
				firstAffiliation?.organization ||
				firstAffiliation?.displayName ||
				normalized?.affiliation ||
				'',
			affiliations,
			isCorresponding: Boolean(entry.isCorresponding)
		};
	}

	function syncAuthorAffiliationsForUsernames(usernames: string[]) {
		const nextAffiliations: Record<string, AuthorAffiliationForm> = {};

		for (const username of usernames) {
			const baseValues = getInitialAffiliationForUsername(username);
			const previousValues = authorAffiliations[username];
			const affiliations = previousValues?.affiliations?.length
				? previousValues.affiliations
				: baseValues.affiliations;
			nextAffiliations[username] = {
				...baseValues,
				...previousValues,
				username,
				name: (previousValues?.name || baseValues.name || username).trim(),
				department: previousValues?.department ?? baseValues.department,
				affiliation: previousValues?.affiliation ?? baseValues.affiliation,
				affiliations,
				isCorresponding:
					previousValues?.isCorresponding ??
					authorSnapshotMatchesReference(baseValues, $store.correspondingAuthor)
			};
		}

		const markedAuthors = Object.values(nextAffiliations).filter((entry) => entry.isCorresponding);
		const hasMatchingCorrespondingAuthor =
			$store.correspondingAuthor &&
			Object.values(nextAffiliations).some((entry) =>
				authorSnapshotMatchesReference(entry, $store.correspondingAuthor)
			);

		if ($store.correspondingAuthor && hasMatchingCorrespondingAuthor) {
			// A paper saved before multiple corresponding authors existed carries the reference but
			// no per-author flags. Seed the flag from it, without clearing marks already made here.
			if (!markedAuthors.length) {
				for (const username of Object.keys(nextAffiliations)) {
					nextAffiliations[username].isCorresponding = authorSnapshotMatchesReference(
						nextAffiliations[username],
						$store.correspondingAuthor
					);
				}
			}
		} else if ($store.correspondingAuthor && !hasMatchingCorrespondingAuthor) {
			$store.correspondingAuthor = null;
		} else if (markedAuthors.length) {
			// Several authors may correspond. Keep the paper's single reference pointing at the
			// first of them, which is what readers written before this expect to find.
			$store.correspondingAuthor = getAuthorReferenceByUsername(markedAuthors[0].username || '');
		}

		authorAffiliations = nextAffiliations;
	}

	$effect(() => {
		if (author?.username && inputAuthorList.length === 0) {
			inputAuthorList = [author.username];
			syncAuthorAffiliationsForUsernames(inputAuthorList);
		}
	});

	function getAuthorByUsername(username: string): User | undefined {
		return authorCatalogue.find((option: User) => option.username === username);
	}

	function getInitialAffiliationForUsername(username: string): AuthorAffiliationForm {
		const selectedAuthor = getAuthorByUsername(username);
		const existing = inicialValue.authorAffiliations?.find(
			(item) =>
				item.username === username ||
				(Boolean(item.userId) && Boolean(selectedAuthor?.id) && item.userId === selectedAuthor?.id)
		);
		const normalizedExisting = normalizeAuthorSnapshot(existing);

		const displayName = [selectedAuthor?.firstName, selectedAuthor?.lastName]
			.filter(Boolean)
			.join(' ')
			.trim();
		const authorAffiliationList = normalizedExisting?.affiliations?.length
			? normalizedExisting.affiliations
			: getAuthorOrcidAffiliations(selectedAuthor).length
				? getAuthorOrcidAffiliations(selectedAuthor)
				: buildLegacyAffiliation(selectedAuthor);
		const firstAffiliation = authorAffiliationList[0];

		return {
			userId: selectedAuthor?.id || normalizedExisting?.userId,
			username,
			name: normalizedExisting?.name || displayName || username,
			email: normalizedExisting?.email || selectedAuthor?.email || '',
			orcid: normalizedExisting?.orcid || selectedAuthor?.orcid || '',
			isCorresponding:
				normalizedExisting?.isCorresponding ||
				authorSnapshotMatchesReference(
					{
						userId: selectedAuthor?.id || normalizedExisting?.userId,
						username,
						name: normalizedExisting?.name || displayName || username
					},
					$store.correspondingAuthor
				),
			department:
				normalizedExisting?.department ||
				firstAffiliation?.department ||
				selectedAuthor?.position ||
				'',
			affiliation:
				normalizedExisting?.affiliation ||
				firstAffiliation?.organization ||
				firstAffiliation?.displayName ||
				selectedAuthor?.institution ||
				'',
			affiliations: authorAffiliationList
		};
	}

	function serializeAuthorAffiliations(): AuthorAffiliationForm[] {
		const snapshots = inputAuthorList
			.map((username) => {
				const selectedAuthor = getAuthorByUsername(username);
				const values = authorAffiliations[username] || getInitialAffiliationForUsername(username);
				const normalizedValues = normalizeAffiliationEntry(values);
				const firstAffiliation = normalizedValues.affiliations[0];

				return {
					userId: selectedAuthor?.id || values.userId,
					username,
					name: normalizedValues.name.trim(),
					email: normalizedValues.email || selectedAuthor?.email || '',
					orcid: normalizedValues.orcid || selectedAuthor?.orcid || '',
					isCorresponding: normalizedValues.isCorresponding,
					department: (firstAffiliation?.department || normalizedValues.department || '').trim(),
					affiliation: (
						firstAffiliation?.organization ||
						firstAffiliation?.displayName ||
						normalizedValues.affiliation ||
						''
					).trim(),
					affiliations: normalizedValues.affiliations.map((affiliation, index) =>
						normalizeAffiliationForm(affiliation, affiliation.id || `affiliation-${index + 1}`)
					)
				};
			})
			.filter((item) => item.name.length > 0);

		return $store.correspondingAuthor
			? snapshots.map((snapshot) => ({
					...snapshot,
					isCorresponding: authorSnapshotMatchesReference(snapshot, $store.correspondingAuthor)
				}))
			: snapshots;
	}

	function correspondingUsernames(): string[] {
		return Object.entries(authorAffiliations)
			.filter(([, values]) => values.isCorresponding)
			.map(([key]) => key);
	}

	function correspondingCount(): number {
		return correspondingUsernames().length;
	}

	/** True when this author cannot be ticked because the paper already names the maximum. */
	function correspondingLimitReached(username: string): boolean {
		if (authorAffiliations[username]?.isCorresponding) return false;
		return correspondingCount() >= MAX_CORRESPONDING_AUTHORS;
	}

	/**
	 * Ticks or unticks one author. A fourth tick is refused outright rather than silently
	 * stealing the mark from someone already selected, and unticking never touches the others.
	 */
	function toggleCorrespondingAuthor(username: string) {
		const turningOn = !authorAffiliations[username]?.isCorresponding;
		if (turningOn && correspondingCount() >= MAX_CORRESPONDING_AUTHORS) return;

		authorAffiliations = {
			...authorAffiliations,
			[username]: { ...authorAffiliations[username], isCorresponding: turningOn }
		};

		// The paper's single reference follows the first author still ticked.
		const [primary] = correspondingUsernames();
		$store.correspondingAuthor = primary ? getAuthorReferenceByUsername(primary) : null;
	}

	function affiliationsFor(username: string): PaperAuthorAffiliationSnapshot[] {
		return authorAffiliations[username]?.affiliations || [];
	}

	/**
	 * The tags shown under Author details, derived straight from the author's affiliation list
	 * in the order it is stored. Adding, removing or reordering an affiliation renumbers them
	 * with no separate bookkeeping, so the user never types a number or an institution twice.
	 */
	function affiliationTags(username: string): Array<{ n: number; label: string }> {
		return affiliationsFor(username).map((affiliation, position) => ({
			n: position + 1,
			label:
				affiliation.displayName ||
				formatAffiliationDisplayName(affiliation) ||
				'Untitled affiliation'
		}));
	}

	function affiliationLimitReached(username: string): boolean {
		return affiliationsFor(username).length >= MAX_AFFILIATIONS_PER_AUTHOR;
	}

	// ══ CATALOGUE ════════════════════════════════════════════════════════════════
	// The affiliations available to THIS submission. Two different things live here and
	// the code keeps them apart on purpose:
	//   catalogue   -- which institutions this submission may draw on;
	//   association -- which of them each author uses, and in what order (see below).
	// The catalogue is derived, so selecting or removing an author recomputes it. An
	// affiliation another author is still using stays, because assigned affiliations are
	// themselves one of the sources.
	let addedAffiliations = $state<PaperAuthorAffiliationSnapshot[]>([]);

	let affiliationCatalogue = $derived(
		collectReusableAffiliations([
			// already assigned on this paper -- keeps in-use entries from disappearing
			...Object.values(authorAffiliations).flatMap((entry) => entry.affiliations || []),
			// what the selected authors already carry: ORCID record and profile
			...inputAuthorList.flatMap((username) => {
				const selectedAuthor = getAuthorByUsername(username);
				return [
					...getAuthorOrcidAffiliations(selectedAuthor),
					...buildLegacyAffiliation(selectedAuthor)
				];
			}),
			// the same authors' earlier papers
			...knownAffiliations,
			// and whatever was typed into the catalogue form on this page
			...addedAffiliations
		])
	);

	let newAffiliation = $state<PaperAuthorAffiliationSnapshot>(createEmptyAffiliation());

	function canAddNewAffiliation(): boolean {
		return Boolean(normalizeAffiliationSnapshot(newAffiliation));
	}

	/** Adds a typed institution to the catalogue. It is not assigned to anyone yet. */
	function addAffiliationToCatalogue() {
		// Same normalisation every other source goes through -- no parallel structure.
		const normalized = normalizeAffiliationSnapshot(newAffiliation, createAffiliationId());
		if (!normalized) return;
		if (affiliationCatalogue.some((entry) => entry.key === affiliationDedupeKey(normalized))) {
			newAffiliation = createEmptyAffiliation();
			return;
		}
		addedAffiliations = [...addedAffiliations, normalized];
		newAffiliation = createEmptyAffiliation();
	}

	// ══ ASSOCIATION ══════════════════════════════════════════════════════════════
	// Which catalogue entries an author uses, in the order the user chose. The order is
	// the array order, which is what gets persisted in the snapshot and what the PDF
	// numbers 1..n -- never alphabetical, never the order the catalogue happens to be in.

	/** The catalogue key currently sitting in one of an author's ordered slots. */
	function slotKey(username: string, slot: number): string {
		const affiliation = affiliationsFor(username)[slot];
		return affiliation ? affiliationDedupeKey(affiliation) : '';
	}

	/** A slot can only be used once the one before it is filled, so 1/2/3 stay contiguous. */
	function slotEnabled(username: string, slot: number): boolean {
		return slot <= affiliationsFor(username).length;
	}

	/** Keys this author already uses elsewhere, so the same institution is not offered twice. */
	function slotTaken(username: string, slot: number, key: string): boolean {
		return affiliationsFor(username).some(
			(affiliation, position) => position !== slot && affiliationDedupeKey(affiliation) === key
		);
	}

	/**
	 * Sets or clears one ordered slot. Clearing compacts the list, so removing the 2nd of
	 * three promotes the 3rd to 2nd and the tags renumber with it -- never 1 then 3.
	 */
	function setAffiliationSlot(username: string, slot: number, key: string) {
		const values = authorAffiliations[username] || getInitialAffiliationForUsername(username);
		const next = [...(values.affiliations || [])];

		if (!key) {
			if (slot >= next.length) return;
			next.splice(slot, 1);
		} else {
			const entry = affiliationCatalogue.find((candidate) => candidate.key === key);
			if (!entry) return;
			if (slotTaken(username, slot, key)) return;
			// copied into this paper's snapshot; the catalogue entry is never mutated
			const copy = { ...entry.affiliation, id: createAffiliationId() };
			if (slot < next.length) next[slot] = copy;
			else next.push(copy);
		}

		if (next.length > MAX_AFFILIATIONS_PER_AUTHOR) return;
		authorAffiliations = {
			...authorAffiliations,
			[username]: { ...values, affiliations: next }
		};
	}

	function validateCorrespondingAuthorForSubmission() {
		const validation = validateCorrespondingAuthorSelection(serializeAuthorAffiliations(), {
			requireOne: true
		});
		if (!validation.ok) {
			alert(validation.message);
			return false;
		}
		return true;
	}

	// function onInputChipSelect(event: CustomEvent<AutocompleteOption<string>>): void {
	// 	inputAuthor = event.detail.label;
	// 	inputComponent.addChip(inputAuthor);
	// 	inputAuthor = '';
	// }

	const onInputValueChange = (e: any) => {
		// ={(e) => (inputAuthorList = e.value)}
		inputAuthor = e.inputValue;
		// inputSkillList = e.value
	};

	function onInvalidHandler(): void {
		// toastStore.trigger({
		// 	message: `"${event.detail.input}" é um valor inválido. Por favor tente novamente!`,
		// 	background: 'preset-filled-error-500'
		// });
	}

	type ValidateArgs = {
		inputValue: string;
	};

	function isValidAuthor(value: ValidateArgs): boolean {
		return authorCatalogue.some((option: User) => option.username === value.inputValue);
	}

	// async function uploadFile() {
	// 	if (!pdfFile) {
	// 		return { result: 'no_file' };
	// 	}

	// 	const formData = new FormData();
	// 	formData.append('file', pdfFile);

	// 	const response = await fetch('/api/pdfs/upload', {
	// 		method: 'POST',
	// 		body: formData
	// 	});

	// 	if (response.ok) {
	// 		const data = await response.json();
	// 		//location.reload(); descomente para atualizar a pagina depois de salvar
	// 		return data;
	// 	} else {
	// 		console.error('Erro ao fazer upload do arquivo:', response.statusText);
	// 	}

	// 	return;
	// }

	// Function to extract abstract from HTML content using regex
	function cleanHtmlText(input: string): string {
		return input
			.replace(/<[^>]*>/g, '')
			.replace(/&nbsp;/g, ' ')
			.replace(/&amp;/g, '&')
			.replace(/&quot;/g, '"')
			.replace(/&#39;/g, "'")
			.replace(/\s+/g, ' ')
			.trim();
	}

	function parseKeywordsText(text: string): string[] {
		const cleaned = text.replace(/^\s*(keywords?|palavras[-\s]?chave)\s*[:-]?\s*/i, '').trim();

		if (!cleaned) return [];

		const parts = cleaned
			.split(/[,;|\u2022\u00b7]/)
			.map((k) => k.trim().replace(/[.;:]$/, ''))
			.filter((k) => k.length > 1 && k.length < 80);

		if (parts.length < 2) return [];

		const unique = [...new Set(parts.map((k) => k.toLowerCase()))];
		return unique.map((lower) => parts.find((p) => p.toLowerCase() === lower) || lower);
	}

	function normalizeToInlineHtml(html: string): string {
		if (!html) return '';
		if (typeof DOMParser === 'undefined') {
			const fallback = html
				.replace(/<\/?(?:p|div|h[1-6]|ul|ol|li|blockquote)[^>]*>/gi, ' ')
				.replace(/<br\s*\/?\s*>/gi, ' ')
				.replace(/\s+/g, ' ')
				.replace(/>\s+</g, '><')
				.trim();

			return fallback ? `<p>${fallback}</p>` : '';
		}

		const parser = new DOMParser();
		const doc = parser.parseFromString(`<div>${html}</div>`, 'text/html');
		const root = doc.body.firstElementChild;
		if (!root) return '';

		type ScriptPosition = 'normal' | 'sup' | 'sub';
		type Segment = { text: string; bold: boolean; italic: boolean; script: ScriptPosition };
		const segments: Segment[] = [];
		const blockTags = new Set([
			'p',
			'div',
			'h1',
			'h2',
			'h3',
			'h4',
			'h5',
			'h6',
			'ul',
			'ol',
			'li',
			'blockquote',
			'table',
			'tr',
			'td',
			'th'
		]);

		const hasBoldStyle = (el: Element): boolean => {
			const style = (el.getAttribute('style') || '').toLowerCase();
			return /font-weight\s*:\s*(bold|[6-9]00)/.test(style);
		};

		const hasItalicStyle = (el: Element): boolean => {
			const style = (el.getAttribute('style') || '').toLowerCase();
			return /font-style\s*:\s*italic/.test(style);
		};

		const getScriptStyle = (el: Element): ScriptPosition | null => {
			const style = (el.getAttribute('style') || '').toLowerCase();
			if (/vertical-align\s*:\s*(super|text-top)/.test(style)) return 'sup';
			if (/vertical-align\s*:\s*(sub|text-bottom)/.test(style)) return 'sub';
			return null;
		};

		const walk = (node: Node, bold: boolean, italic: boolean, script: ScriptPosition) => {
			if (node.nodeType === Node.TEXT_NODE) {
				const text = (node.textContent || '').replace(/\s+/g, ' ');
				if (!text) return;
				segments.push({ text, bold, italic, script });
				return;
			}

			if (node.nodeType !== Node.ELEMENT_NODE) return;

			const el = node as Element;
			const tag = el.tagName.toLowerCase();
			const nextBold = bold || tag === 'strong' || tag === 'b' || hasBoldStyle(el);
			const nextItalic = italic || tag === 'em' || tag === 'i' || hasItalicStyle(el);
			const nextScript =
				tag === 'sup' ? 'sup' : tag === 'sub' ? 'sub' : getScriptStyle(el) || script;

			if (tag === 'br') {
				segments.push({ text: ' ', bold: nextBold, italic: nextItalic, script: nextScript });
				return;
			}

			for (const child of Array.from(el.childNodes)) {
				walk(child, nextBold, nextItalic, nextScript);
			}

			if (blockTags.has(tag)) {
				segments.push({ text: ' ', bold: false, italic: false, script: 'normal' });
			}
		};

		for (const child of Array.from(root.childNodes)) {
			walk(child, false, false, 'normal');
		}

		const merged: Segment[] = [];
		for (const seg of segments) {
			if (!seg.text) continue;
			const last = merged[merged.length - 1];
			if (
				last &&
				last.bold === seg.bold &&
				last.italic === seg.italic &&
				last.script === seg.script
			) {
				last.text += seg.text;
			} else {
				merged.push({ ...seg });
			}
		}

		const escapeHtml = (text: string): string =>
			text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

		const rendered = merged
			.map((seg) => {
				const cleaned = seg.text.replace(/\s+/g, ' ');
				if (!cleaned.trim()) return cleaned;
				let value = escapeHtml(cleaned);
				if (seg.italic) value = `<em>${value}</em>`;
				if (seg.bold) value = `<strong>${value}</strong>`;
				if (seg.script === 'sup') value = `<sup>${value}</sup>`;
				if (seg.script === 'sub') value = `<sub>${value}</sub>`;
				return value;
			})
			.join('')
			.replace(/\s+/g, ' ')
			.replace(/\s*<\/em>\s*<em>\s*/g, ' ')
			.replace(/\s*<\/strong>\s*<strong>\s*/g, ' ')
			.replace(/\s*<\/sup>\s*<sup>\s*/g, '')
			.replace(/\s*<\/sub>\s*<sub>\s*/g, '')
			.replace(/([A-Za-zÀ-ÿ])\s*-\s*([A-Za-zÀ-ÿ])/g, '$1-$2')
			.trim();

		return rendered ? `<p>${rendered}</p>` : '';
	}

	function extractFirstSentenceSplitFromHtml(html: string): { title: string; abstract: string } {
		if (!html || typeof DOMParser === 'undefined') return { title: '', abstract: '' };

		const parser = new DOMParser();
		const doc = parser.parseFromString(html, 'text/html');
		const blockedLabels =
			/^(abstract|resumo|keywords?|palavras[-\s]?chave|introduction|introdu[cç][aã]o|main)\s*:?$/i;

		const candidates = Array.from(doc.body.querySelectorAll('h1,h2,h3,h4,h5,h6,p,div,span'))
			.map((el) => {
				const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
				return {
					element: el,
					text,
					html: (el.innerHTML || '').trim()
				};
			})
			.map((item) => ({
				...item,
				text: item.text.replace(/^\s*(title|t[ií]tulo)\s*[:-]\s*/i, '').trim(),
				html: item.html.replace(/^\s*(?:<[^>]+>\s*)*(title|t[ií]tulo)\s*[:-]\s*/i, '').trim()
			}))
			.filter((item) => item.text.length > 0)
			.filter((item) => !blockedLabels.test(item.text));

		if (candidates.length === 0) return { title: '', abstract: '' };

		const first = candidates[0];
		const walker = doc.createTreeWalker(first.element, NodeFilter.SHOW_TEXT);
		const segments: Array<{ node: Text; start: number; end: number; text: string }> = [];
		let totalLength = 0;
		let current: Node | null;

		while ((current = walker.nextNode())) {
			const node = current as Text;
			const text = node.data;
			if (!text) continue;
			segments.push({ node, start: totalLength, end: totalLength + text.length, text });
			totalLength += text.length;
		}

		if (segments.length === 0) return { title: '', abstract: '' };

		const fullText = segments.map((s) => s.text).join('');
		const sentenceBoundary = fullText.search(/[.!?](?=\s|$)/);

		const locate = (index: number) => {
			const clamped = Math.max(0, Math.min(index, totalLength));
			for (const segment of segments) {
				if (clamped <= segment.end) {
					return { node: segment.node, offset: Math.max(0, clamped - segment.start) };
				}
			}
			const last = segments[segments.length - 1];
			return { node: last.node, offset: last.text.length };
		};

		let title = '';
		let abstract = '';

		if (sentenceBoundary >= 0) {
			const titleEnd = sentenceBoundary + 1;
			const afterBoundary = fullText.slice(titleEnd);
			const leadingSpaces = afterBoundary.match(/^\s+/)?.[0].length || 0;
			const abstractStart = titleEnd + leadingSpaces;

			const titleStartLoc = locate(0);
			const titleEndLoc = locate(titleEnd);
			const abstractStartLoc = locate(abstractStart);
			const abstractEndLoc = locate(totalLength);

			const titleRange = doc.createRange();
			titleRange.setStart(titleStartLoc.node, titleStartLoc.offset);
			titleRange.setEnd(titleEndLoc.node, titleEndLoc.offset);
			const titleContainer = doc.createElement('div');
			titleContainer.appendChild(titleRange.cloneContents());
			title = normalizeToInlineHtml(titleContainer.innerHTML);

			if (abstractStart < totalLength) {
				const abstractRange = doc.createRange();
				abstractRange.setStart(abstractStartLoc.node, abstractStartLoc.offset);
				abstractRange.setEnd(abstractEndLoc.node, abstractEndLoc.offset);
				const abstractContainer = doc.createElement('div');
				abstractContainer.appendChild(abstractRange.cloneContents());
				abstract = normalizeToInlineHtml(abstractContainer.innerHTML);
			}
		} else {
			title = normalizeToInlineHtml(first.html);
		}

		const titleText = cleanHtmlText(title);
		if (titleText.length > 240) {
			title = titleText.slice(0, 240).trim();
		}

		if (!abstract) {
			const fallbackAbstract = candidates
				.slice(1)
				.find(
					(item) =>
						item.text.length > 20 &&
						!/^(keywords?|palavras[-\s]?chave)\s*:?/i.test(item.text) &&
						item.text.toLowerCase() !== titleText.toLowerCase()
				);

			if (fallbackAbstract) {
				abstract = normalizeToInlineHtml(fallbackAbstract.html);
			}
		}

		return {
			title: title.trim(),
			abstract: abstract.trim()
		};
	}

	function extractTitleFromHtml(html: string): string {
		if (!html) return '';

		const titleHeadingRegex =
			/<h[1-6][^>]*>\s*(?:Title|TITLE|title|T[ií]tulo|T[IÍ]TULO)\s*<\/h[1-6]>/i;
		const abstractHeadingRegex =
			/<h[1-6][^>]*>\s*(?:Abstract|ABSTRACT|abstract|Resumo|RESUMO|resumo)\s*<\/h[1-6]>/i;
		const paragraphRegex = /<p[^>]*>([\s\S]*?)<\/p>/gi;

		const titleHeadingMatch = titleHeadingRegex.exec(html);
		const abstractHeadingMatch = abstractHeadingRegex.exec(html);

		const labeledTitleMatch = html.match(
			/<(?:h[1-6]|p|div|span)[^>]*>\s*(?:Title|T[ií]tulo)\s*[:-]\s*([\s\S]*?)<\/(?:h[1-6]|p|div|span)>/i
		);
		if (labeledTitleMatch) {
			const labeledTitle = cleanHtmlText(labeledTitleMatch[1]);
			if (labeledTitle.length >= 3) {
				return labeledTitle;
			}
		}

		if (titleHeadingMatch) {
			const startIndex = titleHeadingMatch.index + titleHeadingMatch[0].length;
			const endIndex = abstractHeadingMatch ? abstractHeadingMatch.index : html.length;
			const betweenTitleAndAbstract = html.substring(startIndex, endIndex);

			let match: RegExpExecArray | null;
			while ((match = paragraphRegex.exec(betweenTitleAndAbstract)) !== null) {
				const paragraphText = cleanHtmlText(match[1]);
				if (paragraphText.length > 0) {
					return paragraphText;
				}
			}
		}

		const allHeadings = [...html.matchAll(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/gi)];
		const abstractIndex = abstractHeadingMatch ? abstractHeadingMatch.index : html.length;
		const disallowedHeadings = new Set([
			'abstract',
			'resumo',
			'keywords',
			'palavras-chave',
			'introduction',
			'introducao',
			'introdução',
			'main'
		]);

		for (const heading of allHeadings) {
			const headingIndex = heading.index ?? 0;
			if (headingIndex >= abstractIndex) continue;

			const text = cleanHtmlText(heading[1]);
			const normalized = text.toLowerCase();
			if (text.length < 3 || disallowedHeadings.has(normalized)) continue;
			return text;
		}

		if (abstractHeadingMatch) {
			const beforeAbstract = html.substring(0, abstractHeadingMatch.index);
			const blocks = [...beforeAbstract.matchAll(/<(?:h[1-6]|p)[^>]*>([\s\S]*?)<\/(?:h[1-6]|p)>/gi)]
				.map((m) => cleanHtmlText(m[1]))
				.filter((t) => t.length >= 3 && t.length <= 240)
				.filter((t) => !/@/.test(t));

			if (blocks.length > 0) {
				const best = blocks.reduce((acc, cur) => (cur.length > acc.length ? cur : acc));
				return best;
			}
		}

		const firstParagraphs = [...html.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)]
			.map((m) => cleanHtmlText(m[1]))
			.filter((t) => t.length >= 3 && t.length <= 240)
			.filter(
				(t) =>
					!/^(abstract|resumo|keywords?|palavras[-\s]?chave|introduction|introdu[cç][aã]o)$/i.test(
						t
					)
			);

		if (firstParagraphs.length > 0) {
			return firstParagraphs[0];
		}

		const genericBlocks = [
			...html.matchAll(/<(?:h[1-6]|p|div|span)[^>]*>([\s\S]*?)<\/(?:h[1-6]|p|div|span)>/gi)
		]
			.map((m) => cleanHtmlText(m[1]))
			.filter((t) => t.length >= 3 && t.length <= 240)
			.filter((t) => !/@/.test(t))
			.filter(
				(t) =>
					!/^(abstract|resumo|keywords?|palavras[-\s]?chave|introduction|introdu[cç][aã]o|main)$/i.test(
						t
					)
			);

		if (genericBlocks.length > 0) {
			return genericBlocks[0];
		}

		const plainText = cleanHtmlText(html);
		const candidateFromPlain = plainText
			.split(/(?<=[.?!])\s+|\n+/)
			.map((t) => t.trim())
			.find(
				(t) =>
					t.length >= 3 &&
					t.length <= 220 &&
					!/^(abstract|resumo|keywords?|palavras[-\s]?chave|introduction|introdu[cç][aã]o|main)$/i.test(
						t
					)
			);

		if (candidateFromPlain) {
			return candidateFromPlain;
		}
		return '';
	}

	function extractAbstractFromHtml(html: string): string {
		if (!html) return '';

		// First try: use only the first paragraph after "Abstract/Resumo" heading.
		const abstractHeadingRegex =
			/<h[1-6][^>]*>\s*(?:Abstract|ABSTRACT|abstract|Resumo|RESUMO|resumo)\s*<\/h[1-6]>/i;
		const abstractHeadingMatch = abstractHeadingRegex.exec(html);

		if (abstractHeadingMatch) {
			const startIndex = abstractHeadingMatch.index + abstractHeadingMatch[0].length;
			const afterHeading = html.substring(startIndex);
			const nextHeadingMatch = /<h[1-6][^>]*>/i.exec(afterHeading);
			const sectionUntilNextHeading = nextHeadingMatch
				? afterHeading.substring(0, nextHeadingMatch.index)
				: afterHeading;

			const paragraphRegex = /<p[^>]*>([\s\S]*?)<\/p>/gi;
			let paragraphMatch: RegExpExecArray | null;
			while ((paragraphMatch = paragraphRegex.exec(sectionUntilNextHeading)) !== null) {
				const text = cleanHtmlText(paragraphMatch[1]);
				if (text.length > 20) {
					return normalizeToInlineHtml(paragraphMatch[1]);
				}
			}
		}

		// Fallback: use only the first valid paragraph after the detected title paragraph.
		const extractedTitle = extractTitleFromHtml(html).trim().toLowerCase();
		const paragraphRegex = /<p[^>]*>([\s\S]*?)<\/p>/gi;
		const paragraphs = [...html.matchAll(paragraphRegex)].map((m) => ({
			html: m[1],
			text: cleanHtmlText(m[1])
		}));

		const titleParagraphIndex = extractedTitle
			? paragraphs.findIndex((p) => p.text.trim().toLowerCase() === extractedTitle)
			: -1;

		const startIndex = titleParagraphIndex >= 0 ? titleParagraphIndex + 1 : 0;

		for (let i = startIndex; i < paragraphs.length; i++) {
			const text = paragraphs[i].text.trim();
			const normalized = text.toLowerCase();

			if (text.length <= 20) continue;
			if (normalized === extractedTitle) continue;
			if (/^(abstract|resumo|keywords?|palavras[-\s]?chave)\s*:?$/i.test(text)) continue;
			return normalizeToInlineHtml(paragraphs[i].html);
		}
		return '';
	}

	function extractKeywordsFromHtml(html: string): string[] {
		if (!html) return [];

		const genericTextBlocks = [
			...html.matchAll(/<(?:p|div|li|span)[^>]*>([\s\S]*?)<\/(?:p|div|li|span)>/gi)
		]
			.map((m) => cleanHtmlText(m[1]))
			.filter((t) => t.length > 0);

		for (const block of genericTextBlocks) {
			if (/(^|\b)(keywords?|palavras[-\s]?chave)\b/i.test(block)) {
				const parsed = parseKeywordsText(block);
				if (parsed.length > 0) {
					return parsed;
				}
			}
		}

		const abstractHeadingRegex =
			/<h[1-6][^>]*>\s*(?:Abstract|ABSTRACT|abstract|Resumo|RESUMO|resumo)\s*<\/h[1-6]>/i;
		const mainHeadingRegex = /<h[1-6][^>]*>\s*(?:Main|MAIN|main)\s*<\/h[1-6]>/i;
		const paragraphRegex = /<p[^>]*>([\s\S]*?)<\/p>/gi;

		const abstractMatch = abstractHeadingRegex.exec(html);
		if (!abstractMatch) {
			return [];
		}

		const afterAbstract = html.substring(abstractMatch.index + abstractMatch[0].length);
		const mainMatch = mainHeadingRegex.exec(afterAbstract);
		const sectionBetweenAbstractAndMain = mainMatch
			? afterAbstract.substring(0, mainMatch.index)
			: afterAbstract;

		const paragraphs: string[] = [];
		let match: RegExpExecArray | null;
		while ((match = paragraphRegex.exec(sectionBetweenAbstractAndMain)) !== null) {
			const text = cleanHtmlText(match[1]);
			if (text.length > 0) paragraphs.push(text);
		}

		if (paragraphs.length >= 1) {
			for (let i = 0; i < Math.min(paragraphs.length, 5); i++) {
				const parsed = parseKeywordsText(paragraphs[i]);
				if (parsed.length > 0) {
					return parsed;
				}
			}
		}

		let keywordsParagraph = paragraphs[1] || paragraphs[0] || '';

		if (!keywordsParagraph.includes(',') && paragraphs.length > 2) {
			const withCommas = paragraphs.slice(1).find((p) => p.includes(','));
			if (withCommas) keywordsParagraph = withCommas;
		}

		keywordsParagraph = keywordsParagraph
			.replace(/^\s*(keywords?|palavras-chave)\s*[:-]?\s*/i, '')
			.trim();

		const keywords = parseKeywordsText(keywordsParagraph);

		const uniqueKeywords = [...new Set(keywords)];
		return uniqueKeywords;
	}

	function isMainDocumentBusy() {
		return (
			mainDocumentUploadState === 'uploading' ||
			mainDocumentUploadState === 'converting' ||
			mainDocumentUploadState === 'extracting' ||
			mainDocumentUploadState === 'processing_images' ||
			mainDocumentUploadState === 'updating_preview'
		);
	}

	function resetExtractedDocumentMetadata() {
		$store.title = '';
		$store.abstract = '';
		$store.keywords = [];
		content = '';
		$store.content = '';
		mainDocumentWarning = '';
	}

	async function convertDocument(file: File, token: number) {
		if (!file) {
			console.error('No file provided');
			return;
		}

		const formData = new FormData();
		formData.append('file', file);

		try {
			mainDocumentUploadState = 'converting';
			mainDocumentStatusMessage = 'Converting document...';
			mainDocumentWarning = '';
			await tick();

			const response = await fetch('/api/dth/convert', {
				method: 'POST',
				body: formData,
				headers: {
					Accept: 'application/json'
				}
			});

			if (!response.ok) {
				const errorData = await response.json().catch(() => ({}));
				throw new Error(
					errorData.message ||
						errorData.error ||
						'Unable to process the document. Please try again.'
				);
			}

			const data = await response.json();
			const convertedHtml = data.html || data.result || '';
			if (token !== activeDocxProcessingToken || docxFile !== file) {
				return;
			}

			mainDocumentUploadState = 'processing_images';
			mainDocumentStatusMessage = 'Processing images...';
			mainDocumentWarning = data.imageProcessingWarning || '';
			await tick();

			mainDocumentUploadState = 'extracting';
			mainDocumentStatusMessage = 'Extracting content...';
			content = convertedHtml;
			$store.content = convertedHtml;

			// Automatically extract and fill abstract
			if (convertedHtml) {
				const firstSentenceSplit = extractFirstSentenceSplitFromHtml(convertedHtml);
				const extractedTitle = firstSentenceSplit.title || extractTitleFromHtml(convertedHtml);
				const extractedAbstract =
					firstSentenceSplit.abstract || extractAbstractFromHtml(convertedHtml);
				const extractedKeywords = extractKeywordsFromHtml(convertedHtml);

				$store.title = extractedTitle || '';
				$store.abstract = extractedAbstract || '';
				$store.keywords = extractedKeywords;
			}

			mainDocumentUploadState = 'updating_preview';
			mainDocumentStatusMessage = 'Updating preview...';
			await tick();

			if (token === activeDocxProcessingToken) {
				mainDocumentUploadState = 'success';
				mainDocumentStatusMessage = 'Document processed successfully.';
				mainDocumentError = '';
			}
		} catch (error) {
			console.error('Error:', error);
			if (token === activeDocxProcessingToken) {
				mainDocumentUploadState = 'error';
				mainDocumentStatusMessage = '';
				mainDocumentError =
					error instanceof Error
						? error.message
						: 'Unable to process the document. Please try again.';
			}
			throw error;
		}
	}

	async function hdlSaveDraft() {
		if (isSavingPaper) return;

		isSavingPaper = true;
		try {
			const selectedAuthors = inputAuthorList
				.map((username) => getAuthorByUsername(username))
				.filter((item): item is User => Boolean(item));
			const serializedAuthorAffiliations = serializeAuthorAffiliations();
			const markedCorrespondingAuthor = serializedAuthorAffiliations.find(
				(item) => item.isCorresponding
			);

			$store.authors = selectedAuthors;
			$store.mainAuthor = $store.authors[0];
			$store.coAuthors = $store.authors.slice(1, $store.authors.length);
			$store.authorAffiliations = serializedAuthorAffiliations;
			$store.correspondingAuthor = markedCorrespondingAuthor
				? getAuthorByUsername(markedCorrespondingAuthor.username || '') ||
					markedCorrespondingAuthor.userId ||
					null
				: null;
			//const uploadResult = await uploadFile();
			// if (
			// 	!$store.pdfUrl ||
			// 	(uploadResult.result !== $store.pdfUrl && uploadResult.result !== 'no_file')
			// ) {
			// 	$store.pdfUrl = uploadResult.result;
			// }
			$store.pdfUrl = 'nope';
			let coverImageIds = normalizePaperCoverIds(
				imageItems.filter((item) => item.id).map((item) => item.id)
			);
			const newCoverImage = imageItems.find((item) => item.file);
			if (newCoverImage?.file) {
				const formData = new FormData();
				formData.append('image', newCoverImage.file);
				const response = await fetch('/api/images/upload', {
					method: 'POST',
					body: formData
				});
				const data = await response.json();
				if (!response.ok || !data.id) {
					throw new Error(data.message || 'Failed to upload paper cover image.');
				}
				coverImageIds = normalizePaperCoverIds([data.id]);
				imageItems = coverImageIds.map((id) => ({
					id,
					previewUrl: `/api/images/${id}`
				}));
			}

			$store.paperPictures = coverImageIds;
			$store.content = content;
			// Riding along with the paper. The server sends these only after the
			// save succeeds, and skips any it has already sent.
			($store as any).pendingAuthorInvitations = pendingAuthors.map((entry, index) => ({
				id: entry.id,
				email: entry.email,
				firstName: entry.firstName,
				lastName: entry.lastName,
				orcid: entry.orcid,
				order: inputAuthorList.length + index
			}));
			const savedPaper = await savePaper($store);

			// Re-seed from what came back, so the UI reflects which invitations
			// the server actually sent and a second save does not look pending.
			const savedPending = (savedPaper as any)?.paper?.pendingAuthorInvitations;
			if (Array.isArray(savedPending)) {
				pendingAuthors = savedPending
					.filter((entry: any) => typeof entry?.email === 'string' && entry.email.trim())
					.map((entry: any) => ({
						id: String(entry.id ?? createAffiliationId()),
						email: String(entry.email).trim(),
						firstName: String(entry.firstName ?? ''),
						lastName: String(entry.lastName ?? ''),
						orcid: String(entry.orcid ?? ''),
						inviteSentAt: entry.inviteSentAt ?? null
					}));
			}

			return $store;
		} finally {
			isSavingPaper = false;
		}
	}

	function hdlSubmit() {
		if (isSavingPaper) return;

		// Show confirmation modal instead of directly submitting
		showSubmitModal = true;
	}

	async function confirmSubmit() {
		if (isSavingPaper) return;

		if (!confirmInformationAccurate) {
			alert('Please confirm that the information submitted is accurate.');
			return;
		}

		if (!confirmPoliciesAgreed) {
			alert('Please confirm that you have read and agree to the platform policies.');
			return;
		}

		if (!validateCorrespondingAuthorForSubmission()) {
			return;
		}

		$store.status = 'reviewer assignment';

		showSubmitModal = false;
		confirmInformationAccurate = false;
		confirmPoliciesAgreed = false;
		await hdlSaveDraft();
	}

	function cancelSubmit() {
		showSubmitModal = false;
		confirmInformationAccurate = false;
		confirmPoliciesAgreed = false;
	}

	// function save() {
	// 	// dispatch('savePaper', { store: $store });
	// }

	function generateDocxPreview(event: any) {
		if (isMainDocumentBusy()) {
			return;
		}

		if (event.acceptedFiles.length === 0) {
			docxPreview = null;
			docxFile = null;
			return;
		}

		const _file = event.acceptedFiles[0];
		const sizeValidation = validateMainPaperFileSize(_file);
		if (!sizeValidation.ok) {
			activeDocxProcessingToken++;
			docxPreview = null;
			docxFile = null;
			mainDocumentUploadState = 'error';
			mainDocumentStatusMessage = '';
			mainDocumentError = sizeValidation.message;
			mainDocumentWarning = '';
			return;
		}

		const token = ++activeDocxProcessingToken;
		docxFile = _file;
		mainDocumentUploadState = 'selected';
		mainDocumentStatusMessage = 'Document selected. Preparing upload...';
		mainDocumentError = '';
		mainDocumentWarning = '';
		resetExtractedDocumentMetadata();

		const reader = new FileReader();
		reader.onload = (event) => {
			if (token === activeDocxProcessingToken) {
				docxPreview = event.target?.result;
				mainDocumentUploadState = 'uploading';
				mainDocumentStatusMessage = 'Uploading document...';
			}
		};
		reader.onerror = () => {
			if (token === activeDocxProcessingToken) {
				mainDocumentUploadState = 'error';
				mainDocumentStatusMessage = '';
				mainDocumentError = 'Unable to read the selected document. Please try again.';
				mainDocumentWarning = '';
			}
		};
		reader.readAsDataURL(_file);
		convertDocument(_file, token).catch(() => {
			// convertDocument already set the user-facing error state.
		});
	}

	interface ImageItem {
		id?: string;
		file?: File;
		previewUrl: string;
	}

	let imageItems: ImageItem[] = $state(
		normalizePaperCoverIds(inicialValue.paperPictures).map((id) => ({
			id,
			previewUrl: `/api/images/${id}`
		}))
	);

	// $effect(() => {
	// 	if (paper?.paperPictures) {
	// 		imageItems = paper.paperPictures.map((id) => ({
	// 			id,
	// 			previewUrl: `/api/images/${id}`
	// 		}));
	// 	}
	// });

	async function handleImageUpload(event: any) {
		const file = event.acceptedFiles[0];
		if (!file) return;

		const reader = new FileReader();
		reader.onload = (e) => {
			imageItems = [{ file, previewUrl: e.target?.result as string }];
		};
		reader.readAsDataURL(file);
	}

	function deleteImage(id: string) {
		imageItems = imageItems.filter((item) => item.id !== id);
	}

	// Function to search ORCID profile
	async function searchOrcidProfile() {
		if (!orcidId.trim()) {
			orcidError = 'Please enter an ORCID ID';
			return;
		}

		// Validate ORCID format (basic validation)
		const orcidRegex = /^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/;
		if (!orcidRegex.test(orcidId)) {
			orcidError = 'Invalid ORCID format. Use format: 0000-0000-0000-0000';
			return;
		}

		isSearchingOrcid = true;
		orcidError = '';

		try {
			const response = await fetch(`/api/orcid/${orcidId}`);

			if (!response.ok) {
				throw new Error('ORCID profile not found');
			}

			const data = await response.json();
			orcidProfile = data.profile;
			orcidError = '';
		} catch (error) {
			console.error('Error fetching ORCID profile:', error);
			orcidError = 'Error fetching ORCID profile. Please check the ID and try again.';
			orcidProfile = null;
		} finally {
			isSearchingOrcid = false;
		}
	}

	// Function to handle ORCID profile selection
	function handleOrcidSelection(event: any) {
		selectedOrcidProfile = event.detail.isSelected;
	}

	/**
	 * Adds a confirmed ORCID profile to the author list.
	 *
	 * Deliberately does FOUR fewer things than before. It no longer calls
	 * `/api/orcid/add-user` (which created a real account), no longer calls
	 * `/api/email/coauthor` (which mailed the person), no longer receives a
	 * plaintext temporary password, and no longer shows one in an `alert()`.
	 *
	 * All of that used to happen from an unsaved form, so merely picking an
	 * ORCID result created an account and contacted a stranger -- irreversibly,
	 * even if the draft was then abandoned. Nothing leaves the browser here
	 * now: the author is held in submission state and the server invites them
	 * only after the draft is persisted.
	 */
	function addOrcidAsCoauthor(event: any) {
		const { profile, email } = event.detail;

		if (!selectedOrcidProfile) {
			orcidError = 'Please select the profile first';
			return;
		}

		const orcidIdentifier = String(
			profile?.['orcid-identifier']?.path ?? profile?.orcidId ?? orcidId ?? ''
		).trim();
		const firstName = String(
			profile?.person?.name?.['given-names']?.value ?? profile?.firstName ?? ''
		).trim();
		const lastName = String(
			profile?.person?.name?.['family-name']?.value ?? profile?.lastName ?? ''
		).trim();

		// An existing account is the better match: use it instead of creating a
		// pending entry that would duplicate the person.
		const existingAccount = authorCatalogue.find(
			(candidate: User) =>
				(orcidIdentifier && String((candidate as any).orcid ?? '') === orcidIdentifier) ||
				(email && String(candidate.email ?? '').toLowerCase() === String(email).toLowerCase())
		);

		if (existingAccount) {
			if (inputAuthorList.includes(existingAccount.username)) {
				orcidError = `${existingAccount.username} is already in the author list.`;
				return;
			}

			inputAuthorList = [...inputAuthorList, existingAccount.username];
			syncAuthorAffiliationsForUsernames(inputAuthorList);
			clearOrcidSearch();
			return;
		}

		const normalizedEmail = String(email ?? '').trim();
		if (!normalizedEmail) {
			orcidError =
				'This ORCID record does not share an email address. Enter one so we can invite this author after you save the draft.';
			return;
		}

		if (isEmailAlreadySelected(normalizedEmail)) {
			orcidError = 'That author is already in the list.';
			return;
		}

		addPendingAuthor({
			email: normalizedEmail,
			firstName,
			lastName,
			orcid: orcidIdentifier
		});

		clearOrcidSearch();
	}

	let pendingAuthorEmail = $state('');
	let pendingAuthorFirstName = $state('');
	let pendingAuthorLastName = $state('');
	let pendingAuthorError = $state('');

	/**
	 * The third way to add an author: straight by e-mail. Until now this was
	 * only a sub-field of the ORCID flow, so an author with neither an account
	 * nor an ORCID record could not be named at all.
	 */
	function addPendingAuthorByEmail() {
		pendingAuthorError = '';
		const email = pendingAuthorEmail.trim();

		if (!email) {
			pendingAuthorError = 'Enter an email address.';
			return;
		}

		if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
			pendingAuthorError = 'Enter a valid email address.';
			return;
		}

		const existingAccount = authorCatalogue.find(
			(candidate: User) => String(candidate.email ?? '').toLowerCase() === email.toLowerCase()
		);

		if (existingAccount) {
			if (inputAuthorList.includes(existingAccount.username)) {
				pendingAuthorError = `${existingAccount.username} is already in the author list.`;
				return;
			}
			inputAuthorList = [...inputAuthorList, existingAccount.username];
			syncAuthorAffiliationsForUsernames(inputAuthorList);
			pendingAuthorEmail = '';
			pendingAuthorFirstName = '';
			pendingAuthorLastName = '';
			return;
		}

		if (isEmailAlreadySelected(email)) {
			pendingAuthorError = 'That author is already in the list.';
			return;
		}

		addPendingAuthor({
			email,
			firstName: pendingAuthorFirstName.trim(),
			lastName: pendingAuthorLastName.trim(),
			orcid: ''
		});

		pendingAuthorEmail = '';
		pendingAuthorFirstName = '';
		pendingAuthorLastName = '';
	}

	// Function to clear ORCID search
	function clearOrcidSearch() {
		orcidId = '';
		orcidProfile = null;
		orcidError = '';
		selectedOrcidProfile = false;
	}

	onMount(() => {
		syncAuthorAffiliationsForUsernames(inputAuthorList);
	});
</script>

<main class="grid p-5">
	<fieldset class="py-4 md:py-6">
		<section id="article-basic-info" class="flex flex-col items-center max-w-[700px] m-auto">
			{#if submissionHub !== undefined}
				<div class="mb-6 w-full"><SubmissionDestination hub={submissionHub} /></div>
			{/if}
			<!-- Step 0: prepare the manuscript. Reuses the existing submission guide -->
			<div class="mb-6 w-full">
				<p
					class="text-xs font-semibold uppercase tracking-wide text-primary-700 dark:text-primary-300 mb-2"
				>
					Step 0 &middot; Prepare your manuscript
				</p>
				<div
					class="mb-3 rounded-lg border border-surface-300 dark:border-surface-700 bg-surface-50 dark:bg-surface-800 p-4"
				>
					<p class="text-sm text-surface-700 dark:text-surface-300">
						Prepare your manuscript using the official SciLedger template before you upload it. The <strong
							>title, abstract and keywords are read from the document itself</strong
						> &mdash; you do not type them here. Review the document first, and if any of those three
						come out wrong, correct the original file and upload it again rather than editing them on
						this page. Check the rendered preview before you continue.
					</p>
					<div class="mt-3 flex flex-wrap gap-3 text-sm">
						<a
							href="/paper-template.docx"
							download
							class="font-medium text-primary-700 underline hover:text-primary-800 dark:text-primary-300 dark:hover:text-primary-200"
						>
							Download the template (.docx)
						</a>
						<a
							href="/help/how-to-submit"
							class="font-medium text-primary-700 underline hover:text-primary-800 dark:text-primary-300 dark:hover:text-primary-200"
						>
							How to submit
						</a>
						<a
							href="/help/support"
							class="font-medium text-primary-700 underline hover:text-primary-800 dark:text-primary-300 dark:hover:text-primary-200"
						>
							Contact support
						</a>
					</div>
				</div>
				<PaperSubmissionGuide />
			</div>

			<div
				class="mb-6 w-full bg-primary-50 dark:bg-primary-900/20 border border-primary-200 dark:border-primary-800 rounded-lg p-4"
			>
				<h2 class="text-xl font-bold text-primary-900 dark:text-primary-100 mb-2">
					Submit Your Paper
				</h2>
				<p class="text-sm text-primary-800 dark:text-primary-200">
					Fill out the form below to submit your paper for peer review. All fields marked with * are
					required. You can save your progress as a draft at any time using the "Save Draft" button
					at the bottom of the page.
				</p>
			</div>

			<div
				class="mb-6 w-full bg-surface-50 dark:bg-surface-800 border border-surface-300 dark:border-surface-700 rounded-lg p-4"
			>
				<p
					class="text-xs font-semibold uppercase tracking-wide text-primary-700 dark:text-primary-300 mb-2"
				>
					Step 1 &middot; Upload the manuscript
				</p>
				<h5 class="text-lg font-semibold mb-1">Upload Paper Document *</h5>
				<p class="text-xs text-surface-600 dark:text-surface-400 mb-3">
					Upload your paper in DOCX format first. Title, abstract, and keywords will be auto-filled
					when available. Maximum size: {MAIN_PAPER_FILE_LIMIT_LABEL}.
				</p>
				<div
					class:pointer-events-none={isMainDocumentBusy()}
					class:opacity-60={isMainDocumentBusy()}
				>
					<FileUpload
						name="docx-files"
						accept=".docx,.doc"
						maxFiles={1}
						subtext="Attach only 1 DOCX file."
						onFileChange={generateDocxPreview}
						onFileReject={() => {
							mainDocumentUploadState = 'error';
							mainDocumentStatusMessage = '';
							mainDocumentError = 'Please select a valid DOCX file.';
							mainDocumentWarning = '';
						}}
						classes="w-full"
						allowDrop
					>
						{#snippet iconInterface()}<IconDropzone class="size-8" />{/snippet}
						{#snippet iconFile()}<IconFile class="size-4" />{/snippet}
						{#snippet iconFileRemove()}<IconRemove class="size-4" />{/snippet}
					</FileUpload>
				</div>
				{#if mainDocumentStatusMessage}
					<div
						class="mt-3 rounded-lg border border-primary-200 bg-primary-50 px-3 py-2 text-sm text-primary-800 dark:border-primary-800 dark:bg-primary-950/40 dark:text-primary-200"
					>
						{mainDocumentStatusMessage}
					</div>
				{/if}
				{#if mainDocumentUploadState === 'success' && docxFile}
					<div
						class="mt-3 rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-800 dark:border-green-800 dark:bg-green-950/40 dark:text-green-200"
					>
						{docxFile.name} processed. Metadata and preview were updated from this document.
					</div>
				{/if}
				{#if mainDocumentWarning}
					<div
						class="mt-3 rounded-lg border border-yellow-200 bg-yellow-50 px-3 py-2 text-sm text-yellow-800 dark:border-yellow-800 dark:bg-yellow-950/40 dark:text-yellow-200"
					>
						{mainDocumentWarning}
					</div>
				{/if}
				{#if mainDocumentError}
					<div
						class="mt-3 rounded-lg border border-error-200 bg-error-50 px-3 py-2 text-sm text-error-700 dark:border-error-800 dark:bg-error-950/40 dark:text-error-300"
					>
						{mainDocumentError}
					</div>
				{/if}
			</div>
			<p
				class="text-xs font-semibold uppercase tracking-wide text-primary-700 dark:text-primary-300 mb-2"
			>
				Step 2 &middot; Check what was extracted
			</p>
			<section class="mb-4 w-full" aria-labelledby="title-label">
				<p id="title-label" class="block mb-1 font-semibold">Title *</p>
				<p class="text-xs text-surface-600 dark:text-surface-400 mb-2">
					Extracted from the uploaded document. To change it, update the document and upload it
					again.
				</p>
				<div
					class="w-full min-h-[80px] p-4 rounded-lg bg-surface-100 dark:bg-surface-900 text-lg font-semibold break-words"
				>
					{#if titleDisplayHtml}
						<SafeHtml html={titleDisplayHtml} mode="inline" />
					{:else}
						<p class="text-sm font-normal italic text-surface-500 dark:text-surface-400">
							Will be filled from the uploaded document.
						</p>
					{/if}
				</div>
			</section>

			<section class="mb-4 w-full" aria-labelledby="abstract-label">
				<p id="abstract-label" class="block mb-1 font-semibold">Abstract *</p>
				<p class="text-xs text-surface-600 dark:text-surface-400 mb-2">
					Extracted from the uploaded document. To change it, update the document and upload it
					again.
				</p>
				<div
					class="w-full max-h-96 overflow-y-auto p-4 rounded-lg bg-surface-100 dark:bg-surface-900 break-words"
				>
					{#if abstractDisplayHtml}
						<SafeHtml html={abstractDisplayHtml} />
					{:else}
						<p class="text-sm italic text-surface-500 dark:text-surface-400">
							Will be filled from the uploaded document.
						</p>
					{/if}
				</div>
			</section>

			<section class="mb-4 w-full" aria-labelledby="keywords-label">
				<p id="keywords-label" class="block mb-1 font-semibold">Keywords *</p>
				<p class="text-xs text-surface-600 dark:text-surface-400 mb-2">
					Extracted from the uploaded document. To change them, update the document and upload it
					again.
				</p>
				<div class="w-full p-4 rounded-lg bg-surface-100 dark:bg-surface-900">
					{#if keywordDisplayList.length > 0}
						<ul class="flex flex-wrap gap-2">
							{#each keywordDisplayList as keyword, index (`${index}-${keyword}`)}
								<li class="preset-filled-primary-500 px-3 py-1 rounded-base break-words">
									{keyword}
								</li>
							{/each}
						</ul>
					{:else}
						<p class="text-sm italic text-surface-500 dark:text-surface-400">
							Will be filled from the uploaded document.
						</p>
					{/if}
				</div>
			</section>

			<!-- Rendered preview, immediately below the extracted metadata -->
			<section class="mb-4 w-full" aria-labelledby="preview-label">
				<p id="preview-label" class="block mb-1 font-semibold">Paper preview</p>
				{#if mainDocumentError}
					<p class="text-xs text-error-700 mb-2 dark:text-error-300">
						The document could not be rendered. Correct the original file, upload it again and check
						the preview below. If it still does not render, contact support.
					</p>
				{:else if isMainDocumentBusy()}
					<p class="text-xs text-surface-600 dark:text-surface-400 mb-2">
						{mainDocumentStatusMessage || 'Processing the document...'}
					</p>
				{:else if !content}
					<p class="text-xs text-surface-600 dark:text-surface-400 mb-2">
						Upload the manuscript above to see how it will be rendered.
					</p>
				{:else}
					<p class="text-xs text-surface-600 dark:text-surface-400 mb-2">
						Check this rendering before you continue. If anything is wrong, correct the original
						document and upload it again.
					</p>
				{/if}
				<div class="mb-8" id="docx">
					<div
						class="border border-gray-300 p-4 h-[80vh] w-full overflow-auto dark:border-surface-600"
					>
						{#if content}
							<div
								class="mt-4 text-surface-950 prose prose-m max-w-none [&>p]:text-lg [&>ol>li]:text-base [&>ol>li]:marker:text-primary-500 [&>*:first-child]:mb-7 [&>*:first-child]:border-b [&>*:first-child]:border-surface-200 [&>*:first-child]:pb-4 [&>*:first-child]:text-3xl [&>*:first-child]:font-bold [&>*:first-child]:leading-tight [&>*:first-child]:tracking-normal [&>*:first-child]:text-surface-950 [&>*:first-child]:break-words md:[&>*:first-child]:text-4xl paper-content paper-preview-content dark:text-surface-50 dark:prose-invert"
							>
								<SafeHtml html={content} />
							</div>
						{:else if docxPreview}
							<div class="mt-4 overflow-auto">
								<p class="text-center text-green-500">DOCX file selected</p>
								<!-- Note: Browsers cannot directly preview DOCX files -->
								<p class="text-center text-gray-500 text-sm dark:text-surface-400">
									Preview not available for DOCX files
								</p>
							</div>
						{:else}
							<p class="text-center text-gray-500 dark:text-surface-400">No DOCX file selected</p>
						{/if}
					</div>
				</div>
			</section>
			<p
				class="text-xs font-semibold uppercase tracking-wide text-primary-700 dark:text-primary-300 mb-2"
			>
				Step 3 &middot; Authors Information
			</p>
			<section id="authors" class="w-full flex flex-col gap-2">
				<p class="block mb-1 font-semibold">Authors *</p>
				<!-- The authoritative author list. The input box below only takes input: its own chips are hidden so the authors are not listed twice. -->
				{#if inputAuthorList.length > 0}
					<p class="text-xs text-surface-600 dark:text-surface-400">
						The order defines the authorship. The first author is the main author.
					</p>
					{#if inputAuthorList.length > 1}
						<p class="text-xs text-surface-500 dark:text-surface-500">
							Drag an author with the mouse to reorder, or use the arrows.
						</p>
					{/if}
					<ul class="flex flex-wrap gap-2">
						{#each inputAuthorList as username, authorIndex (username)}
							<li
								class="flex items-center gap-2 rounded-base border border-surface-300 dark:border-surface-600 bg-surface-100 dark:bg-surface-800 px-3 py-1"
								class:opacity-40={draggingAuthorIndex === authorIndex}
								class:ring-2={dropTargetIndex === authorIndex &&
									draggingAuthorIndex !== authorIndex}
								class:ring-primary-500={dropTargetIndex === authorIndex &&
									draggingAuthorIndex !== authorIndex}
								draggable="true"
								role="listitem"
								aria-roledescription="Draggable author"
								aria-label={`${username}, position ${authorIndex + 1} of ${inputAuthorList.length}`}
								ondragstart={() => onAuthorDragStart(authorIndex)}
								ondragover={(event) => {
									event.preventDefault();
									dropTargetIndex = authorIndex;
								}}
								ondragleave={() => {
									if (dropTargetIndex === authorIndex) dropTargetIndex = null;
								}}
								ondrop={(event) => {
									event.preventDefault();
									onAuthorDrop(authorIndex);
								}}
								ondragend={() => {
									draggingAuthorIndex = null;
									dropTargetIndex = null;
								}}
							>
								<span class="cursor-grab select-none text-surface-400" aria-hidden="true"
									>&#8942;&#8942;</span
								>
								<span class="text-xs font-semibold text-surface-500 dark:text-surface-400"
									>{authorIndex + 1}</span
								>
								<span class="text-sm">{username}</span>
								{#if authorIndex === 0}
									<span class="badge preset-filled-primary-500 text-xs">Main</span>
								{/if}
								<!-- Keyboard and screen-reader route to the same reorder: a drag is pointer-only -->
								<button
									type="button"
									class="text-surface-500 hover:text-surface-900 disabled:opacity-30 dark:hover:text-surface-50 dark:text-surface-400"
									disabled={authorIndex === 0}
									aria-label={`Move ${username} earlier`}
									onclick={() => moveAuthor(authorIndex, authorIndex - 1)}>&larr;</button
								>
								<button
									type="button"
									class="text-surface-500 hover:text-surface-900 disabled:opacity-30 dark:hover:text-surface-50 dark:text-surface-400"
									disabled={authorIndex === inputAuthorList.length - 1}
									aria-label={`Move ${username} later`}
									onclick={() => moveAuthor(authorIndex, authorIndex + 1)}>&rarr;</button
								>
								<button
									type="button"
									class="text-surface-500 hover:text-error-500 dark:text-surface-400"
									aria-label={`Remove ${username}`}
									onclick={() => removeAuthor(authorIndex)}>&times;</button
								>
							</li>
						{/each}
					</ul>
				{/if}

				<p class="text-xs text-surface-600 dark:text-surface-400 mb-2">
					Add all authors of this paper. Type the username and select it from the list below, or use
					the ORCID search to find and add co-authors.
				</p>
				<TagsInput
					base="grid !h-auto "
					value={inputAuthorList}
					{onInputValueChange}
					onValueChange={(e) => {
						inputAuthorList = e.value;
						syncAuthorAffiliationsForUsernames(inputAuthorList);
					}}
					onValueInvalid={onInvalidHandler}
					placeholder="Add author..."
					tagBackground="preset-filled-primary-500"
					classes="w-full max-w-[90vw] max-h-48 p-4 overflow-y-auto bg-surface-100 dark:bg-surface-900 rounded-lg"
					tagListClasses="hidden"
					inputClasses="!outline-none bg-transparent border-none"
					gap="gap-2"
					tagClasses="px-3 py-1 rounded-base gap-3"
					validate={isValidAuthor}
				></TagsInput>

				<div class="card w-full max-h-40 mb-4 overflow-y-auto" tabindex="-1">
					<Autocomplete
						input={inputAuthor}
						inputList={inputAuthorList}
						options={authorCatalogue}
						denylist={inputAuthorList}
						emptyState="Author not found."
						regionEmpty="px-3 py-2 text-sm text-surface-500 dark:text-surface-300"
						onSelect={(option) => {
							inputAuthorList = [...inputAuthorList, option.username];
							syncAuthorAffiliationsForUsernames(inputAuthorList);
						}}
					/>
				</div>
			</section>

			<section id="affiliations" class="mb-4 w-full">
				<div class="bg-surface-50 dark:bg-surface-800 rounded-lg p-4 border">
					<h3 class="text-lg font-semibold mb-2 text-surface-900 dark:text-surface-100">
						Affiliations
					</h3>
					<p class="text-xs text-surface-600 dark:text-surface-400 mb-3">
						The institutions available to this submission, gathered from the authors you selected.
						Add any that are missing here, then assign them to each author below.
					</p>

					{#if inputAuthorList.length === 0}
						<p class="text-sm text-surface-500 dark:text-surface-400">
							Select the authors first — their existing affiliations are gathered here
							automatically.
						</p>
					{:else}
						{#if affiliationCatalogue.length === 0}
							<p
								class="rounded-lg border border-dashed border-surface-300 p-3 text-sm text-surface-500 dark:border-surface-600 dark:text-surface-400"
							>
								No affiliation on file for these authors yet. Add the first one below.
							</p>
						{:else}
							<ul class="mb-3 flex flex-wrap gap-1.5">
								{#each affiliationCatalogue as entry (entry.key)}
									<li
										class="inline-flex items-center gap-2 rounded-full border border-surface-300 bg-white px-3 py-1 text-xs text-surface-700 dark:border-surface-600 dark:bg-surface-900 dark:text-surface-200"
									>
										{entry.displayName}
									</li>
								{/each}
							</ul>
						{/if}

						<div
							class="rounded-lg border border-surface-200 bg-white p-3 dark:border-surface-700 dark:bg-surface-900"
						>
							<p
								class="mb-2 text-xs font-semibold uppercase tracking-wide text-surface-500 dark:text-surface-400"
							>
								Add affiliation
							</p>
							<div class="grid grid-cols-1 gap-3 md:grid-cols-2">
								<div>
									<label
										for="new-affiliation-organization"
										class="mb-1 block text-xs font-medium text-surface-600 dark:text-surface-400"
									>
										Organization / Institution
									</label>
									<input
										id="new-affiliation-organization"
										type="text"
										bind:value={newAffiliation.organization}
										placeholder="Universidade Federal do Rio Grande do Norte"
										class="w-full rounded-lg border border-surface-300 bg-white p-2 text-sm dark:border-surface-600 dark:bg-surface-900"
									/>
								</div>
								<div>
									<label
										for="new-affiliation-department"
										class="mb-1 block text-xs font-medium text-surface-600 dark:text-surface-400"
									>
										Department
									</label>
									<input
										id="new-affiliation-department"
										type="text"
										bind:value={newAffiliation.department}
										placeholder="Instituto Metrópole Digital"
										class="w-full rounded-lg border border-surface-300 bg-white p-2 text-sm dark:border-surface-600 dark:bg-surface-900"
									/>
								</div>
								<div>
									<label
										for="new-affiliation-city"
										class="mb-1 block text-xs font-medium text-surface-600 dark:text-surface-400"
									>
										City
									</label>
									<input
										id="new-affiliation-city"
										type="text"
										bind:value={newAffiliation.city}
										placeholder="Natal"
										class="w-full rounded-lg border border-surface-300 bg-white p-2 text-sm dark:border-surface-600 dark:bg-surface-900"
									/>
								</div>
								<div>
									<label
										for="new-affiliation-country"
										class="mb-1 block text-xs font-medium text-surface-600 dark:text-surface-400"
									>
										Country
									</label>
									<input
										id="new-affiliation-country"
										type="text"
										bind:value={newAffiliation.country}
										placeholder="Brasil"
										class="w-full rounded-lg border border-surface-300 bg-white p-2 text-sm dark:border-surface-600 dark:bg-surface-900"
									/>
								</div>
								<div>
									<label
										for="new-affiliation-rorId"
										class="mb-1 block text-xs font-medium text-surface-600 dark:text-surface-400"
									>
										ROR ID
									</label>
									<input
										id="new-affiliation-rorId"
										type="text"
										bind:value={newAffiliation.rorId}
										placeholder="https://ror.org/..."
										class="w-full rounded-lg border border-surface-300 bg-white p-2 text-sm dark:border-surface-600 dark:bg-surface-900"
									/>
								</div>
							</div>
							<button
								type="button"
								onclick={addAffiliationToCatalogue}
								disabled={!canAddNewAffiliation()}
								class="mt-3 rounded-lg border border-primary-200 px-3 py-1.5 text-xs font-medium text-primary-700 hover:bg-primary-50 disabled:cursor-not-allowed disabled:border-surface-200 disabled:text-surface-400 dark:border-primary-700 dark:text-primary-200 dark:hover:bg-primary-950/40"
							>
								+ Add affiliation
							</button>
						</div>
					{/if}
				</div>
			</section>

			<section class="mb-4 w-full">
				<div class="bg-surface-50 dark:bg-surface-800 rounded-lg p-4 border">
					<h3 class="text-lg font-semibold mb-2 text-surface-900 dark:text-surface-100">
						Author Details
					</h3>
					<p class="text-xs text-surface-600 dark:text-surface-400 mb-3">
						Define how each author should appear in the paper, including the corresponding author
						and paper-specific affiliations.
					</p>

					{#if inputAuthorList.length === 0}
						<p class="text-sm text-surface-500 dark:text-surface-400">
							Add at least one author to fill affiliation details.
						</p>
					{:else}
						<div class="space-y-4">
							{#each inputAuthorList as username (username)}
								{#if authorAffiliations[username]}
									<div
										class="rounded-lg border border-surface-300 dark:border-surface-600 bg-white dark:bg-surface-900 p-3"
									>
										<div
											class="mb-3 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between"
										>
											<div>
												<p class="text-sm font-semibold text-surface-800 dark:text-surface-100">
													{authorAffiliations[username].name || username}
													<span class="text-surface-500 font-normal dark:text-surface-400">
														(@{username})</span
													>
												</p>
												{#if authorAffiliations[username].orcid}
													<a
														href={`https://orcid.org/${authorAffiliations[username].orcid}`}
														target="_blank"
														rel="noopener"
														class="mt-1 inline-flex text-xs font-medium text-primary-600 hover:text-primary-700 hover:underline dark:hover:text-primary-300 dark:text-primary-400"
													>
														ORCID {authorAffiliations[username].orcid}
													</a>
												{/if}
											</div>
											<div class="flex flex-wrap items-center gap-2">
												<label
													class="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-surface-300 px-3 py-2 text-xs font-medium text-surface-700 hover:bg-surface-50 dark:border-surface-600 dark:text-surface-200 dark:hover:bg-surface-800"
												>
													<input
														type="checkbox"
														checked={authorAffiliations[username].isCorresponding}
														disabled={correspondingLimitReached(username)}
														onchange={() => toggleCorrespondingAuthor(username)}
														class="h-4 w-4 rounded text-primary-500 disabled:cursor-not-allowed dark:text-primary-400"
													/>
													Corresponding Author
												</label>
												{#if correspondingLimitReached(username)}
													<span class="text-xs text-amber-700 dark:text-amber-300">
														This paper already names {MAX_CORRESPONDING_AUTHORS} corresponding authors.
														Untick one to choose another.
													</span>
												{:else}
													<span class="text-xs text-surface-500 dark:text-surface-400">
														{correspondingCount()}/{MAX_CORRESPONDING_AUTHORS} selected
													</span>
												{/if}
											</div>
										</div>

										<div class="mt-4">
											<p
												class="mb-2 text-xs font-semibold uppercase tracking-wide text-surface-500 dark:text-surface-400"
											>
												Affiliation
											</p>
											{#if affiliationCatalogue.length === 0}
												<p
													class="rounded-lg border border-dashed border-surface-300 p-3 text-sm text-surface-500 dark:border-surface-600 dark:text-surface-400"
												>
													The submission has no affiliations yet. Add one in <strong
														>Affiliations</strong
													> above, then assign it here.
												</p>
											{:else}
												<div class="space-y-2">
													{#each Array(MAX_AFFILIATIONS_PER_AUTHOR) as _slot, slot (slot)}
														{#if slotEnabled(username, slot)}
															<div class="flex items-center gap-2">
																<span
																	class="w-7 shrink-0 text-xs font-semibold text-surface-500 dark:text-surface-400"
																	>{slot + 1}<sup>a</sup></span
																>
																<select
																	aria-label={`Affiliation ${slot + 1} for ${username}`}
																	value={slotKey(username, slot)}
																	onchange={(event) =>
																		setAffiliationSlot(username, slot, event.currentTarget.value)}
																	class="w-full rounded-lg border border-surface-300 bg-white p-2 text-sm dark:border-surface-600 dark:bg-surface-900"
																>
																	<option value="">— not set —</option>
																	{#each affiliationCatalogue as entry (entry.key)}
																		<option
																			value={entry.key}
																			disabled={slotTaken(username, slot, entry.key)}
																		>
																			{entry.displayName}
																		</option>
																	{/each}
																</select>
															</div>
														{/if}
													{/each}
												</div>
												{#if affiliationLimitReached(username)}
													<p
														class="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800 dark:border-amber-700 dark:bg-amber-900/20 dark:text-amber-100"
													>
														Limit reached: an author can use at most {MAX_AFFILIATIONS_PER_AUTHOR} affiliations.
														Clear one to choose another.
													</p>
												{/if}
											{/if}
										</div>

										<div class="mt-4">
											<p
												class="mb-2 text-xs font-semibold uppercase tracking-wide text-surface-500 dark:text-surface-400"
											>
												Author details
											</p>
											<div class="grid grid-cols-1 gap-3">
												<div>
													<label
														for={`author-display-name-${username}`}
														class="block text-xs font-medium text-surface-600 dark:text-surface-400 mb-1"
													>
														Display name
													</label>
													<input
														id={`author-display-name-${username}`}
														type="text"
														bind:value={authorAffiliations[username].name}
														placeholder="Full author name"
														class="w-full p-2 border border-surface-300 dark:border-surface-600 rounded-lg text-sm bg-white dark:bg-surface-800"
													/>
												</div>
											</div>
											{#if affiliationTags(username).length}
												<div class="mt-3 flex flex-wrap gap-1.5">
													{#each affiliationTags(username) as tag (tag.n)}
														<span
															class="inline-flex items-center gap-1.5 rounded-full border border-surface-300 bg-surface-50 px-2.5 py-1 text-xs text-surface-700 dark:border-surface-600 dark:bg-surface-800 dark:text-surface-200"
														>
															<sup class="font-semibold text-primary-700 dark:text-primary-300"
																>{tag.n}</sup
															>
															{tag.label}
														</span>
													{/each}
												</div>
											{:else}
												<p class="mt-3 text-xs text-surface-500 dark:text-surface-400">
													Affiliation tags appear here automatically once this author has an
													affiliation.
												</p>
											{/if}
										</div>
									</div>
								{/if}
							{/each}
						</div>
					{/if}
				</div>
			</section>

			<!-- The two ways to name an author who has no account yet, side by side -->
			<div class="mb-6 grid w-full gap-4 lg:grid-cols-2 lg:items-start">
				<!-- Add an author by email, and the list of authors awaiting an invitation -->
				<section class="mb-6 w-full">
					<div class="bg-surface-50 dark:bg-surface-800 rounded-lg p-4 border">
						<h3 class="text-lg font-semibold mb-3 text-surface-900 dark:text-surface-100">
							Invite an author by email
						</h3>
						<p class="text-xs text-surface-600 dark:text-surface-400 mb-3">
							For an author with no SciLedger account and no ORCID record. They are invited
							<strong>only after you save the draft</strong>.
						</p>

						<div class="grid gap-2 sm:grid-cols-[1fr_1fr_1.5fr_auto] sm:items-end">
							<div>
								<label for="pending-author-first" class="block mb-1 text-sm font-medium">
									First name
								</label>
								<input
									id="pending-author-first"
									type="text"
									bind:value={pendingAuthorFirstName}
									class="input w-full"
									placeholder="Ada"
								/>
							</div>
							<div>
								<label for="pending-author-last" class="block mb-1 text-sm font-medium">
									Last name
								</label>
								<input
									id="pending-author-last"
									type="text"
									bind:value={pendingAuthorLastName}
									class="input w-full"
									placeholder="Lovelace"
								/>
							</div>
							<div>
								<label for="pending-author-email" class="block mb-1 text-sm font-medium">
									Email
								</label>
								<input
									id="pending-author-email"
									type="email"
									bind:value={pendingAuthorEmail}
									class="input w-full"
									placeholder="ada@university.edu"
								/>
							</div>
							<button
								type="button"
								class="btn preset-filled-primary-500 whitespace-nowrap"
								onclick={addPendingAuthorByEmail}
							>
								Add author
							</button>
						</div>

						{#if pendingAuthorError}
							<p class="mt-2 text-sm text-red-600 dark:text-red-400">{pendingAuthorError}</p>
						{/if}

						{#if pendingAuthors.length > 0}
							<div class="mt-4 space-y-2">
								<p class="text-sm font-medium text-surface-900 dark:text-surface-100">
									Authors awaiting an invitation
								</p>
								<ul class="space-y-2">
									{#each pendingAuthors as entry (entry.id)}
										<li
											class="flex items-center justify-between gap-3 rounded-md border border-amber-200 bg-amber-50 p-3 dark:border-amber-800 dark:bg-amber-900/20"
										>
											<div class="min-w-0">
												<p class="truncate text-sm font-medium text-amber-900 dark:text-amber-200">
													{pendingAuthorDisplayName(entry)}
												</p>
												<p class="truncate text-xs text-amber-800 dark:text-amber-300">
													{entry.email}{entry.orcid ? ` · ORCID ${entry.orcid}` : ''}
												</p>
												<p class="text-xs text-amber-800 dark:text-amber-300">
													{#if entry.inviteSentAt}
														Invitation sent
													{:else}
														Will be invited when you save this draft
													{/if}
												</p>
											</div>
											<button
												type="button"
												class="btn btn-sm preset-tonal whitespace-nowrap"
												onclick={() => removePendingAuthor(entry.id)}
											>
												Remove
											</button>
										</li>
									{/each}
								</ul>
							</div>
						{/if}
					</div>
				</section>

				<!-- ORCID Search Section -->
				<section class="mb-6 w-full">
					<div class="bg-surface-50 dark:bg-surface-800 rounded-lg p-4 border">
						<h3 class="text-lg font-semibold mb-3 text-surface-900 dark:text-surface-100">
							ORCID Profile Search & Add Co-authors
						</h3>
						<p class="text-xs text-surface-600 dark:text-surface-400 mb-3">
							Search for co-authors by their ORCID iD (e.g., 0000-0000-0000-0000). If they do not
							have a SciLedger account yet, they are added to the list below and invited by email
							<strong>after you save the draft</strong> &mdash; nothing is sent while you are still editing.
						</p>

						<div class="flex gap-2 mb-4">
							<div class="flex-1">
								<label for="orcid-input" class="block mb-1 text-sm font-medium"> ORCID ID </label>
								<input
									id="orcid-input"
									type="text"
									bind:value={orcidId}
									placeholder="0000-0000-0000-0000"
									class="w-full p-2 border border-surface-300 rounded-lg text-sm dark:border-surface-600"
									disabled={isSearchingOrcid}
								/>
							</div>
							<div class="flex items-end gap-2">
								<button
									type="button"
									onclick={searchOrcidProfile}
									disabled={isSearchingOrcid || !orcidId.trim()}
									class="bg-primary-500 hover:bg-primary-600 disabled:bg-surface-300 text-white px-4 py-2 rounded-lg text-sm font-medium transition-colors"
								>
									{#if isSearchingOrcid}
										Searching...
									{:else}
										Search
									{/if}
								</button>

								{#if orcidProfile || orcidId}
									<button
										type="button"
										onclick={clearOrcidSearch}
										disabled={isSearchingOrcid}
										class="bg-surface-500 hover:bg-surface-600 disabled:bg-surface-300 text-white px-3 py-2 rounded-lg text-sm transition-colors"
									>
										Clear
									</button>
								{/if}
							</div>
						</div>

						{#if orcidError}
							<div
								class="mb-3 p-3 bg-error-100 border border-error-300 text-error-700 rounded-lg text-sm dark:bg-error-900/40 dark:border-error-800 dark:text-error-300"
							>
								{orcidError}
							</div>
						{/if}

						{#if isSearchingOrcid}
							<div class="flex items-center justify-center py-8">
								<div class="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-500"></div>
								<span class="ml-2 text-sm text-surface-600 dark:text-surface-300"
									>Searching ORCID profile...</span
								>
							</div>
						{/if}

						{#if orcidProfile}
							<div class="mt-4">
								<h4 class="text-md font-medium mb-2 text-surface-800 dark:text-surface-200">
									Found Profile:
								</h4>
								<OrcidProfile
									profile={orcidProfile}
									showAddButton={true}
									canSelect={true}
									isSelected={selectedOrcidProfile}
									isAdding={isAddingOrcidUser}
									on:select={handleOrcidSelection}
									on:addAsCoauthor={addOrcidAsCoauthor}
								/>
							</div>
						{/if}
					</div>
				</section>
			</div>

			<!-- Current Author Profile (if no ORCID search) -->
			<!-- {#if !orcidProfile}
				<OrcidProfile profile={author} />
			{/if} -->

			<!-- {$store.abstract}
			<section class="mb-4 w-full">
				<label for="content" class="block mb-1">Content</label>
				<RichTextEditor
					id="content"
					bind:content={$store.content}
					placeholder="Enter the content..."
				/>
			</section> -->

			<!-- {$store.content} -->

			<!-- Scopus Classification Section - Multiple Classifications -->
			<section class="mb-6 w-full">
				<div class="bg-surface-50 dark:bg-surface-800 rounded-lg p-4 border">
					<h3 class="text-lg font-semibold mb-3 text-surface-900 dark:text-surface-100">
						Scopus Subject Classification *
					</h3>
					<p class="text-xs text-surface-600 dark:text-surface-400 mb-3">
						Add one or more subject classifications that best match your paper's content. You can
						add multiple areas if your paper is interdisciplinary.
					</p>

					<!-- Display added classifications -->
					{#if scopusClassifications.length > 0}
						<div class="mb-4 space-y-2">
							<div class="block text-sm font-medium text-surface-700 dark:text-surface-300 mb-2">
								Added Classifications:
							</div>
							<div class="flex flex-wrap gap-2">
								{#each scopusClassifications as classification, index}
									<div
										class="flex items-center gap-2 bg-primary-100 dark:bg-primary-900/30 border border-primary-300 dark:border-primary-700 rounded-lg px-3 py-2 group hover:bg-primary-200 dark:hover:bg-primary-900/50 transition-colors"
									>
										<div class="flex flex-col">
											<span class="text-sm font-semibold text-primary-900 dark:text-primary-100">
												{classification.area}
											</span>
											<span class="text-xs text-primary-700 dark:text-primary-300">
												{classification.subArea}
											</span>
										</div>
										<button
											type="button"
											onclick={() => removeScopusClassification(index)}
											class="ml-2 text-error-600 hover:text-error-800 dark:text-error-400 dark:hover:text-error-300 transition-colors"
											title="Remove classification"
											aria-label="Remove classification"
										>
											<svg
												xmlns="http://www.w3.org/2000/svg"
												class="h-5 w-5"
												viewBox="0 0 20 20"
												fill="currentColor"
											>
												<path
													fill-rule="evenodd"
													d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z"
													clip-rule="evenodd"
												/>
											</svg>
										</button>
									</div>
								{/each}
							</div>
						</div>
					{/if}

					<!-- Form to add new classification -->
					<div
						class="bg-white dark:bg-surface-900 rounded-lg p-3 border border-surface-300 dark:border-surface-700"
					>
						<div class="block text-sm font-medium text-surface-700 dark:text-surface-300 mb-2">
							Add New Classification:
						</div>
						<div class="grid grid-cols-1 md:grid-cols-2 gap-3 mb-3">
							<!-- Scopus Area -->
							<div>
								<label
									for="new-scopus-area"
									class="block mb-1 text-xs font-medium text-surface-600 dark:text-surface-400"
								>
									Subject Area
								</label>
								<select
									id="new-scopus-area"
									bind:value={newScopusArea}
									onchange={handleScopusAreaChange}
									class="w-full p-2 border border-surface-300 dark:border-surface-600 rounded-lg text-sm bg-white dark:bg-surface-800 focus:ring-2 focus:ring-primary-500 focus:border-transparent"
								>
									<option value="">Select a subject area...</option>
									{#each getAllAreaNames() as areaName}
										<option value={areaName}>{areaName}</option>
									{/each}
								</select>
							</div>

							<!-- Scopus Sub-Area -->
							<div>
								<label
									for="new-scopus-subarea"
									class="block mb-1 text-xs font-medium text-surface-600 dark:text-surface-400"
								>
									Subject Sub-Area
								</label>
								<select
									id="new-scopus-subarea"
									bind:value={newScopusSubArea}
									disabled={!newScopusArea}
									class="w-full p-2 border border-surface-300 dark:border-surface-600 rounded-lg text-sm bg-white dark:bg-surface-800 disabled:bg-surface-200 dark:disabled:bg-surface-700 disabled:cursor-not-allowed focus:ring-2 focus:ring-primary-500 focus:border-transparent"
								>
									<option value="">
										{newScopusArea ? 'Select a sub-area...' : 'First select an area'}
									</option>
									{#each availableScopusSubAreas as subArea}
										<option value={subArea.name}>{subArea.name}</option>
									{/each}
								</select>
							</div>
						</div>

						<button
							type="button"
							onclick={addScopusClassification}
							disabled={!newScopusArea || !newScopusSubArea}
							class="w-full bg-primary-500 hover:bg-primary-600 disabled:bg-surface-300 dark:disabled:bg-surface-700 disabled:cursor-not-allowed text-white px-4 py-2 rounded-lg text-sm font-medium transition-colors flex items-center justify-center gap-2"
						>
							<svg
								xmlns="http://www.w3.org/2000/svg"
								class="h-5 w-5"
								viewBox="0 0 20 20"
								fill="currentColor"
							>
								<path
									fill-rule="evenodd"
									d="M10 3a1 1 0 011 1v5h5a1 1 0 110 2h-5v5a1 1 0 11-2 0v-5H4a1 1 0 110-2h5V4a1 1 0 011-1z"
									clip-rule="evenodd"
								/>
							</svg>
							Add Classification
						</button>
					</div>

					<p class="mt-3 text-xs text-surface-600 dark:text-surface-400">
						💡 Tip: You can add multiple classifications if your paper spans different subject
						areas.
					</p>
				</div>
			</section>

			<section>
				{#if page.url.pathname.includes('edit')}
					<!-- <PapersImages /> AKI MUDAR DEPOIS DA DEFESA -->
				{/if}
			</section>

			<!-- Supplementary Files Section -->
			<section
				class="w-full bg-white/95 dark:bg-surface-900/95 backdrop-blur-sm border border-surface-200/80 dark:border-surface-700 rounded-2xl p-5 mb-6 shadow-[0_10px_35px_-20px_rgba(0,0,0,0.45)]"
			>
				<div class="mb-4 pb-4 border-b border-surface-200 dark:border-surface-700">
					<h3 class="text-xl font-semibold text-surface-900 dark:text-surface-100 tracking-tight">
						Supplementary Files (max {SUPPLEMENTARY_FILES_TOTAL_LIMIT_LABEL} total)
					</h3>
					<p class="text-sm text-surface-600 dark:text-surface-400 mt-1">
						Upload direct supplementary files up to {SUPPLEMENTARY_FILES_TOTAL_LIMIT_LABEL} combined.
					</p>
				</div>

				{#if supplementaryFiles.length > 0}
					<div class="mb-5 space-y-2">
						<div class="block text-sm font-semibold text-surface-700 dark:text-surface-300 mb-2">
							Uploaded Files ({supplementaryFiles.length}):
						</div>
						<div class="space-y-3">
							{#each supplementaryFiles as file, index}
								<div
									class="bg-gradient-to-r from-surface-50 to-white dark:from-surface-800 dark:to-surface-800/80 border border-surface-200 dark:border-surface-700 rounded-xl p-4 group hover:border-primary-300 dark:hover:border-primary-600 hover:shadow-md transition-all duration-200"
								>
									<div class="flex justify-between items-start mb-2">
										<div class="flex-1">
											<div class="flex items-center gap-2 mb-1">
												<div
													class="w-6 h-6 rounded-md border border-surface-300 dark:border-surface-600 bg-white dark:bg-surface-900 text-surface-700 dark:text-surface-300 flex items-center justify-center"
												>
													<svg
														xmlns="http://www.w3.org/2000/svg"
														class="h-4 w-4"
														viewBox="0 0 20 20"
														fill="currentColor"
													>
														<path
															d="M8 16.5a1 1 0 11-2 0 1 1 0 012 0zM15 7a2 2 0 11-4 0 2 2 0 014 0zM16.824 15.80a2 2 0 00-1.02-1.496c.726-.447 1.596-.481 2.831-.919C19.884 12.846 20 12.469 20 12a2 2 0 00-2-2h-2.172a2 2 0 00-1.414.586l-.828-.828A2.5 2.5 0 0013.586 9H15a1 1 0 100-2h-1.172a2.5 2.5 0 00-1.768.732l-.828-.828A2 2 0 009.172 8H7a2 2 0 00-2 2v4a2 2 0 002 2h5a2 2 0 001.824-1.2z"
														/>
													</svg>
												</div>
												<h4
													class="font-semibold text-surface-900 dark:text-surface-100 tracking-tight flex-1 truncate"
												>
													{file.title}
												</h4>
											</div>
											<div class="text-xs text-surface-500 dark:text-surface-400 mt-1 font-mono">
												{file.filename} • {(file.fileSize! / 1024 / 1024).toFixed(2)}MB
											</div>
											{#if file.description}
												<p
													class="text-sm text-surface-600 dark:text-surface-400 mt-2 leading-relaxed"
												>
													{file.description}
												</p>
											{/if}
										</div>
										<button
											type="button"
											onclick={() => removeSupplementaryFile(index)}
											class="ml-2 text-error-600 hover:text-error-800 dark:text-error-400 dark:hover:text-error-300 transition-colors flex-shrink-0 p-1 rounded-md hover:bg-error-50 dark:hover:bg-error-900/20"
											title="Remove file"
											aria-label="Remove file"
										>
											<svg
												xmlns="http://www.w3.org/2000/svg"
												class="h-5 w-5"
												viewBox="0 0 20 20"
												fill="currentColor"
											>
												<path
													fill-rule="evenodd"
													d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z"
													clip-rule="evenodd"
												/>
											</svg>
										</button>
									</div>
								</div>
							{/each}
						</div>
					</div>
				{/if}

				<div
					class="bg-gradient-to-b from-surface-50 to-white dark:from-surface-800 dark:to-surface-900 rounded-xl p-4 border border-surface-200 dark:border-surface-700"
				>
					<div class="block text-sm font-semibold text-surface-700 dark:text-surface-300 mb-3">
						Add Supplementary Files
					</div>

					{#if supplementaryUploadError}
						<div
							class="mb-3 p-3 bg-error-50 dark:bg-error-900/20 border border-error-200 dark:border-error-700 rounded-lg text-sm text-error-700 dark:text-error-300"
						>
							{supplementaryUploadError}
						</div>
					{/if}

					<!-- Storage Usage Indicator -->
					<div class="mb-4 p-3 bg-surface-100 dark:bg-surface-800 rounded-lg">
						<div class="flex items-center justify-between mb-2">
							<span class="text-xs font-medium text-surface-600 dark:text-surface-400"
								>Total Storage Used</span
							>
							<span class="text-xs font-semibold text-surface-700 dark:text-surface-300">
								{getFormattedSize(getCurrentUsedSize())} / {SUPPLEMENTARY_FILES_TOTAL_LIMIT_LABEL}
							</span>
						</div>
						<div class="w-full bg-surface-200 dark:bg-surface-700 rounded-full h-2">
							<div
								class="bg-gradient-to-r from-primary-500 to-primary-600 h-2 rounded-full transition-all duration-300"
								style="width: {(getCurrentUsedSize() / MAX_TOTAL_SIZE) * 100}%"
							></div>
						</div>
						<p class="text-xs text-surface-500 dark:text-surface-400 mt-2">
							Available space: {getFormattedSize(getAvailableSpace())}
						</p>
					</div>

					<div class="grid grid-cols-1 gap-3">
						<div
							class="border-2 border-dashed border-surface-300 dark:border-surface-600 rounded-lg p-6 hover:border-primary-400 dark:hover:border-primary-500 transition-colors"
						>
							<label
								for="supplementary-file-input"
								class="block mb-2 text-sm font-medium text-surface-700 dark:text-surface-300"
							>
								Select one or more files (any format, max {getFormattedSize(getAvailableSpace())})
							</label>
							<input
								id="supplementary-file-input"
								type="file"
								onchange={handleSupplementaryFileInputChange}
								multiple
								class="block w-full text-sm text-surface-700 dark:text-surface-300 file:mr-4 file:py-2 file:px-4 file:rounded-md file:border-0 file:text-sm file:font-semibold file:bg-primary-600 file:text-white hover:file:bg-primary-700"
								disabled={isUploadingSupplementaryFiles || getAvailableSpace() <= 0}
							/>
						</div>

						{#if pendingSupplementaryFiles.length > 0}
							<div
								class="p-3 bg-primary-50 dark:bg-primary-900/20 border border-primary-200 dark:border-primary-700 rounded-lg"
							>
								<p class="text-sm font-medium text-primary-700 dark:text-primary-300 mb-2">
									{pendingSupplementaryFiles.length} file(s) selected and ready for upload
								</p>
								<div class="space-y-2 max-h-48 overflow-auto">
									{#each pendingSupplementaryFiles as pending, index}
										<div
											class="flex items-center justify-between gap-2 text-xs bg-white dark:bg-surface-800 border border-primary-200 dark:border-primary-800 rounded-md p-2"
										>
											<div class="min-w-0">
												<p class="font-medium text-surface-800 dark:text-surface-200 truncate">
													{pending.filename}
												</p>
												<p class="text-surface-500 dark:text-surface-400">
													{(pending.fileSize! / 1024 / 1024).toFixed(2)}MB
												</p>
											</div>
											<button
												type="button"
												onclick={() => removePendingSupplementaryFile(index)}
												class="text-error-600 hover:text-error-700 text-xs px-2 py-1 rounded hover:bg-error-50 dark:hover:bg-error-900/20 dark:hover:text-error-300"
											>
												Remove
											</button>
										</div>
									{/each}
								</div>
							</div>
						{/if}

						<div class="text-xs text-surface-600 dark:text-surface-400">
							{#if pendingSupplementaryFiles.length > 0}
								Ready to upload. Click "Upload Selected Files".
							{:else}
								Choose one or more files to enable batch upload.
							{/if}
						</div>

						<button
							type="button"
							onclick={uploadPendingSupplementaryFiles}
							disabled={pendingSupplementaryFiles.length === 0 || isUploadingSupplementaryFiles}
							class="w-full bg-gradient-to-r from-primary-600 to-primary-700 hover:from-primary-700 hover:to-primary-800 disabled:from-surface-300 disabled:to-surface-300 dark:disabled:from-surface-700 dark:disabled:to-surface-700 disabled:cursor-not-allowed text-white px-4 py-2.5 rounded-lg text-sm font-semibold transition-all flex items-center justify-center gap-2 shadow-sm hover:shadow-md"
						>
							{isUploadingSupplementaryFiles ? 'Uploading files...' : 'Upload Selected Files'}
						</button>
					</div>
				</div>
			</section>

			<div class="mt-4">
				<h5 class="text-lg font-semibold mb-1">
					Paper Cover Image <span class="text-primary-600 dark:text-primary-400"
						>(Main/Featured)</span
					>
				</h5>
				<p class="text-xs text-surface-600 dark:text-surface-400 mb-3">
					Upload one main image that will appear at the beginning of your article. Selecting a new
					image replaces the current cover. This field is optional.
				</p>
				<div class="grid grid-cols-2 gap-4">
					<div
						class="border-2 border-dashed border-surface-300 rounded-lg p-4 dark:border-surface-600"
					>
						<FileUpload
							name="paper-images"
							onFileChange={handleImageUpload}
							maxFiles={1}
							accept="image/*"
						>
							<button class="btn variant-filled">
								<span>{imageItems.length > 0 ? 'Replace Image' : 'Add Image'}</span>
							</button>
						</FileUpload>
					</div>

					{#if imageItems.length > 0}
						<div class="grid grid-cols-1 gap-2 mt-4">
							{#each imageItems as item, index}
								<div class="relative group">
									<img
										src={item.previewUrl}
										alt="Paper images"
										class="w-full h-32 object-cover rounded-lg"
									/>
									<button
										class="absolute top-2 right-2 p-2 bg-red-500 hover:bg-red-600 text-white rounded-full shadow-lg"
										aria-label="Delete image"
										onclick={(e) => {
											e.preventDefault();
											if (confirm('Are you sure you want to delete this image?')) {
												if (item.id) deleteImage(item.id);
												imageItems = imageItems.filter((_, i) => i !== index);
											}
										}}
									>
										<svg
											xmlns="http://www.w3.org/2000/svg"
											class="h-5 w-5"
											viewBox="0 0 20 20"
											fill="currentColor"
										>
											<path
												fill-rule="evenodd"
												d="M9 2a1 1 0 00-.894.553L7.382 4H4a1 1 0 000 2v10a2 2 0 002 2h8a2 2 0 002-2V6a1 1 0 100-2h-3.382l-.724-1.447A1 1 0 0011 2H9zM7 8a1 1 0 012 0v6a1 1 0 11-2 0V8zm5-1a1 1 0 00-1 1v6a1 1 0 102 0V8a1 1 0 00-1-1z"
												clip-rule="evenodd"
											/>
										</svg>
									</button>
								</div>
							{/each}
						</div>
					{/if}
				</div>
			</div>

			<div class="my-4 w-full">
				<div>
					<!--  <FileUpload name="files" bind:files on:change={onChangeHandler}>
						 {#snippet message()}
							 {#if fileName}
								 <span class="font-bold text-surface-900-100">Selected file: {fileName}</span>
								
							{:else}
								 <span class="font-bold text-surface-900-100">Select a pdf</span>
								
							{/if}
							
						{/snippet}
						 {#snippet meta()}
							 <span class="text-surface-900-100">Ou solte os arquivos aqui</span>
							
						{/snippet}
						
					</FileUpload> -->

					<!-- PDF ESSE ABAIXO EH O BOM, descomente para usar -->
					<!-- <FileUpload
						name="files"
						accept="application/pdf"
						maxFiles={1}
						subtext="Attach only 1 file."
						onFileChange={generatePreview}
						onFileReject={console.error}
						classes="w-full"
						allowDrop
					>
						{#snippet iconInterface()}<IconDropzone class="size-8" />{/snippet}
						{#snippet iconFile()}<IconFile class="size-4" />{/snippet}
						{#snippet iconFileRemove()}<IconRemove class="size-4" />{/snippet}
					</FileUpload> -->
				</div>
			</div>
		</section>
		<section id="article-body" class="flex flex-col items-center max-w-[700px] m-auto"></section>

		<hr class="my-4" />
		<section id="pdf" class="md:max-w-[1280px] w-full px-3 flex flex-col m-auto">
			<section id="pdf" class=" p-4">
				<!-- <img
					src={image}
					alt="PDF"
					class="w-full h-auto object-cover rounded-lg shadow-lg"
					loading="lazy"
				/> -->
			</section>
			<hr class="" />
		</section>

		<!-- <div class="mb-8">
			<div class="border border-gray-300 p-4 h-[80vh] w-full dark:border-surface-600">
				{#if pdfPaperPreview}
					<iframe src={`${pdfPaperPreview}`} title="PDF file" frameborder="1" class="h-full w-full"
					></iframe>
				{:else if $store.pdfUrl}
					<iframe
						src={`/api/pdfs/${$store.pdfUrl}`}
						title="PDF file"
						frameborder="1"
						class="h-full w-full"
					></iframe>
				{:else}
					<p class="text-center text-gray-500 dark:text-surface-400">No PDF selected</p>
				{/if}
			</div>
		</div> -->
	</fieldset>

	<div class="flex justify-end gap-3 mt-6 pr-5">
		<button
			class="bg-primary-500 text-white rounded-lg px-4 py-2 disabled:cursor-not-allowed disabled:opacity-60"
			onclick={hdlSaveDraft}
			disabled={isSavingPaper}
		>
			{isSavingPaper ? 'Saving...' : 'Save Draft'}
		</button>
		{#if page.url.pathname.includes('edit')}
			<button
				class="bg-primary-500 text-white rounded-lg px-4 py-2 disabled:cursor-not-allowed disabled:opacity-60"
				onclick={hdlSubmit}
				disabled={isSavingPaper}
			>
				Submit Article
			</button>
		{/if}
	</div>

	<!-- Submission Confirmation Modal -->
	{#if showSubmitModal}
		<div class="fixed inset-0 z-50 overflow-y-auto">
			<button
				type="button"
				class="absolute inset-0 w-full h-full bg-black bg-opacity-50"
				onclick={cancelSubmit}
				aria-label="Close confirmation modal"
			></button>
			<div
				class="relative z-10 flex min-h-full items-start justify-center p-4 py-8 sm:items-center"
			>
				<div
					class="flex max-h-[calc(100dvh-4rem)] w-full max-w-md flex-col overflow-hidden rounded-lg bg-white shadow-xl dark:bg-surface-900"
					role="dialog"
					aria-modal="true"
					aria-labelledby="submit-confirmation-title"
				>
					<div class="overflow-y-auto p-6">
						<h2
							id="submit-confirmation-title"
							class="text-2xl font-bold text-gray-900 mb-4 dark:text-surface-50"
						>
							Confirm Submission
						</h2>
						{#if submissionHub !== undefined}
							<div class="mb-4"><SubmissionDestination hub={submissionHub} compact /></div>
						{/if}

						<div
							class="mb-4 p-4 bg-yellow-50 border border-yellow-200 rounded-lg dark:bg-yellow-950/40 dark:border-yellow-800"
						>
							<p class="text-yellow-800 font-semibold mb-2 dark:text-yellow-200">
								Important: This action cannot be undone!
							</p>
							<p class="text-gray-700 dark:text-surface-200">
								Once you submit your article for review, you will not be able to edit it until the
								review process is complete.
							</p>
						</div>

						<div class="mb-6">
							<p class="text-gray-700 mb-3 font-semibold dark:text-surface-200">
								Please verify the following before submitting:
							</p>
							<ul
								class="list-disc list-inside space-y-1 text-gray-700 text-sm ml-2 dark:text-surface-200"
							>
								<li>All required information is complete and accurate</li>
								<li>DOCX files are uploaded correctly</li>
								<li>All authors and affiliations are correct</li>
								<li>Keywords and subject areas are appropriate</li>
								<li>Abstract accurately represents your work</li>
							</ul>
						</div>

						<div class="mb-4">
							<label class="flex items-start gap-2 cursor-pointer">
								<input
									type="checkbox"
									bind:checked={confirmInformationAccurate}
									class="mt-1 w-4 h-4 text-primary-500 rounded dark:text-primary-400"
								/>
								<span class="text-sm text-gray-700 dark:text-surface-200">
									I confirm that all information submitted in this article is accurate and truthful.
									I understand that submitting false or misleading information may result in
									rejection or retraction of the article.
								</span>
							</label>
						</div>

						<div class="mb-6">
							<label class="flex items-start gap-2 cursor-pointer">
								<input
									type="checkbox"
									bind:checked={confirmPoliciesAgreed}
									class="mt-1 w-4 h-4 text-primary-500 rounded dark:text-primary-400"
								/>
								<span class="text-sm text-gray-700 dark:text-surface-200">
									I have read and agree to the <a
										href="/policies"
										target="_blank"
										class="text-primary-500 hover:text-primary-600 underline font-semibold dark:text-primary-400 dark:hover:text-primary-300"
										>platform policies</a
									>, including publishing ethics, data sharing, and conflict of interest guidelines.
								</span>
							</label>
						</div>
					</div>
					<div
						class="flex flex-shrink-0 gap-3 justify-end border-t border-gray-200 bg-white p-4 dark:border-surface-700 dark:bg-surface-900"
					>
						<button
							class="px-4 py-2 text-gray-700 bg-gray-200 rounded-lg hover:bg-gray-300 dark:text-surface-200 dark:bg-surface-700 dark:hover:bg-surface-700"
							onclick={cancelSubmit}
						>
							Cancel
						</button>
						<button
							class="px-4 py-2 text-white rounded-lg {confirmInformationAccurate &&
							confirmPoliciesAgreed &&
							!isSavingPaper
								? 'bg-primary-500 hover:bg-primary-600'
								: 'bg-gray-400 cursor-not-allowed'}"
							onclick={confirmSubmit}
							disabled={!confirmInformationAccurate || !confirmPoliciesAgreed || isSavingPaper}
						>
							{isSavingPaper ? 'Submitting...' : 'Confirm & Submit'}
						</button>
					</div>
				</div>
			</div>
		</div>
	{/if}
</main>
