<script lang="ts">
	import { goto, invalidateAll } from '$app/navigation';
	import { post } from '$lib/utils/index.js';
	import type { Paper } from '$lib/types/Paper';
	import PaperPreview from '$lib/PaperList/PaperPreview.svelte';
	import { page } from '$app/stores';
	import type { User } from '$lib/types/User';
	import Icon from '@iconify/svelte';
	import type { Hub } from '$lib/types/Hub';
	import ReviewerModal from '$lib/components/ReviewerModal/ReviewerModal.svelte';
	import PaperReviewerInvite from '$lib/components/PaperReviewerInvite/PaperReviewerInvite.svelte';
	import ManageReviewerDeadline from '$lib/components/ReviewerManagement/ManageReviewerDeadline.svelte';
	import { hasHubPublication } from '$lib/helpers/paperPublicationModel';
	import {
		DEFAULT_MIN_ACCEPTED_REVIEWERS,
		countAcceptedReviewers
	} from '$lib/helpers/reviewerRequirements';
	import { normalizePaperCoverIds } from '$lib/utils/paperFileValidation';
	import {
		countReviewerInvitations,
		type ReviewerInvitationRow
	} from '$lib/helpers/reviewerInvitationSummary';

	interface Props {
		data: any;
	}

	let { data }: Props = $props();
	let peer_review: string = $state('');
	let paper: Paper | null = $state(data.paper);
	let isHubOwner: boolean = $state(!!(data as any).isHubOwner);
	let canManageHub: boolean = $state(!!(data as any).canManageHub);
	let isApprovingPublication = $state(false);
	let approvePublicationError = $state('');
	let isHubPublication = $derived(!!paper && hasHubPublication(paper));
	let isStandalonePaper = $derived(!!paper && !isHubPublication);
	// Hub reviewers for the Hub invite panel.
	let reviewers = $derived(data.effectiveReviewers ?? []);
	// Standalone papers: the authors pick from every platform reviewer.
	let reviewerCandidates = $derived(data.standaloneReviewerCandidates ?? []);
	let paymentGate = $derived((data as any).paymentGate ?? null);
	let hasPaperPaymentCaptured = $derived(
		paymentGate?.state === 'captured' ||
			(!!paper?.paymentHold?.stripePaymentIntentId && paper?.paymentHold?.status === 'captured')
	);
	let requiresPaymentBeforeInviting = $derived(
		Boolean(paymentGate?.required && !paymentGate?.allowed)
	);
	let canEditReviewerAssignments = $derived(isStandalonePaper);
	// Platform minimum of accepted reviewers before "Submit to Review" (enforced on the server too).
	let minAcceptedReviewers = $derived(data.minAcceptedReviewers ?? DEFAULT_MIN_ACCEPTED_REVIEWERS);
	let acceptedReviewerCount = $derived(countAcceptedReviewers(paper));
	let hasEnoughReviewers = $derived(acceptedReviewerCount >= minAcceptedReviewers);
	// Invitations come from their own collection (see the page load); the paper only
	// lists reviewers once they accept.
	let reviewerInvitations: ReviewerInvitationRow[] = $derived(data.reviewerInvitations ?? []);
	let invitationCounts = $derived(countReviewerInvitations(reviewerInvitations));
	const INVITATION_STATUS_LABELS: Record<ReviewerInvitationRow['status'], string> = {
		pending: 'Pending',
		accepted: 'Accepted',
		declined: 'Declined',
		expired: 'Expired'
	};
	const INVITATION_STATUS_CLASSES: Record<ReviewerInvitationRow['status'], string> = {
		pending: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/40 dark:text-yellow-200',
		accepted: 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-200',
		declined: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200',
		expired: 'bg-surface-200 text-surface-700 dark:bg-surface-800 dark:text-surface-300'
	};
	const SEND_TO_REVIEW_CONFIRMATION_WORD = 'SUBMIT';

	interface ImageItem {
		id?: string;
		file?: File;
		previewUrl: string;
	}

	let imageItems: ImageItem[] = $state([]);
	let isLinkedToHub: boolean = $state(false);
	let selectedReviewers: string[] = $state([]);
	let availableHubs: Hub[] = $state([]);
	let isLoadingHubs: boolean = $state(false);
	let selectedHub: string | null = $state(null);
	let showSendToReviewConfirm = $state(false);
	let sendToReviewConfirmation = $state('');

	$effect(() => {
		if (paper?.paperPictures) {
			imageItems = normalizePaperCoverIds(paper.paperPictures).map((id) => ({
				id,
				previewUrl: `/api/images/${id}`
			}));
		}
	});

	async function handleSavePaper() {
		if (!paper) return;
		if (paper.hubId && !canManageHub) {
			alert('Hub-linked papers must be managed by the hub manager or editor-in-chief.');
			return;
		}

		try {
			// Se o paper NÃO tem hub, exigir pagamento
			if (requiresPaymentBeforeInviting) {
				goto(`/publish/payment-hold?paperId=${paper.id}`);
				return;
			}

			if (!hasEnoughReviewers) {
				alert(
					`You need at least ${minAcceptedReviewers} reviewer(s) to accept before submitting to review. Currently ${acceptedReviewerCount} accepted.`
				);
				return;
			}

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
			}

			const updatedPaper = {
				...paper,
				selectedReviewers,
				peerReviewType: peer_review,
				status: 'in review',
				paperPictures: coverImageIds
			};

			const response = await post(`/publish/reviewer-assignment/${updatedPaper.id}`, updatedPaper);

			if (response.paper) {
				const [poolResponse, reviewAssignments] = await Promise.all([
					post(`/api/paperspool/${updatedPaper.id}/update-price`, {
						price: updatedPaper.price
					}),
					post(`/api/review/assign`, {
						paperId: updatedPaper.id,
						reviewerIds: selectedReviewers,
						peerReviewType: peer_review
					})
				]);

				if (poolResponse.success && reviewAssignments.success) {
					showSendToReviewConfirm = false;
					sendToReviewConfirmation = '';
					goto(`/publish/`);
				} else {
					alert('Failed to update price or assign reviewers');
				}
			} else {
				alert(response.error ?? `Issue: ${JSON.stringify(response)}`);
			}
		} catch (error) {
			console.error(error);
			alert('An error occurred. Please try again.');
		}
	}

	async function hdlSaveDraft() {
		if (!paper) return;
		if (paper.hubId && !canManageHub) {
			alert('Hub-linked papers must be managed by the hub manager or editor-in-chief.');
			return;
		}

		try {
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
			}

			const draftPaper = {
				...paper,
				selectedReviewers,
				peerReviewType: peer_review,
				status: 'reviewer assignment',
				paperPictures: coverImageIds
			};

			const response = await post(`/publish/reviewer-assignment/${draftPaper.id}`, draftPaper);

			if (response.paper) {
				alert('Draft saved successfully');
				paper = response.paper;
				imageItems = coverImageIds.map((id) => ({
					id,
					previewUrl: `/api/images/${id}`
				}));
			} else {
				alert(`Failed to save draft: ${JSON.stringify(response)}`);
			}
		} catch (error) {
			console.error('Error saving draft:', error);
			alert('Failed to save draft. Please try again.');
		}
	}

	async function loadHubs() {
		isLoadingHubs = true;
		try {
			// Change from '/hubs' to the current route which has the GET handler
			const response = await fetch(`/publish/reviewer-assignment/${paper?.id}`);
			const data = await response.json();

			if (data.success) {
				availableHubs = data.hubs
					.filter((hub: { status: string }) => hub.status === 'open')
					.sort((a: { title: string }, b: { title: string }) => a.title.localeCompare(b.title));
			} else {
				console.error('Failed to load hubs:', data.message);
			}
		} catch (error) {
			console.error('Error loading hubs:', error);
		} finally {
			isLoadingHubs = false;
		}
	}
	$effect(() => {
		if (isLinkedToHub) {
			loadHubs();
		}
	});

	async function confirmHubSelection() {
		try {
			if (!paper || !selectedHub) return;
			if (paper.hubId && !canManageHub) {
				alert(
					'Only the hub manager or editor-in-chief can change reviewer assignment for this paper.'
				);
				return;
			}

			const updatedPaper = {
				...paper,
				hubId: selectedHub,
				isLinkedToHub: true
			};

			const response = await post(`/publish/reviewer-assignment/${paper.id}`, updatedPaper);

			if (response.paper) {
				alert('Hub linked successfully!');
				paper = response.paper;
			} else {
				alert('Failed to link hub.');
			}
		} catch (error) {
			console.error('Error confirming hub selection:', error);
			alert('An error occurred while linking the hub.');
		}
	}

	async function approvePublication() {
		if (!paper?.id) return;
		isApprovingPublication = true;
		approvePublicationError = '';
		try {
			const resp = await fetch(`/api/papers/${paper.id}/approve-publication`, { method: 'POST' });
			const result = await resp.json();
			if (!resp.ok) {
				approvePublicationError = result.error || 'Failed to approve publication';
				return;
			}
			paper = { ...paper, status: result.status || 'published' } as Paper;
			await goto(`/publish/published/${paper.id}`);
		} catch (error) {
			console.error('Error approving publication:', error);
			approvePublicationError = 'Network error. Please try again.';
		} finally {
			isApprovingPublication = false;
		}
	}

	async function goToPaymentHold() {
		if (!paper?.id) return;
		await goto(`/publish/payment-hold?paperId=${paper.id}`);
	}

	function openSendToReviewConfirm() {
		sendToReviewConfirmation = '';
		showSendToReviewConfirm = true;
	}
</script>

<!-- UI HTML -->
<div class="grid grid-cols-[1fr_1fr_1fr] p-5">
	<div></div>
	<div class="flex justify-between gap-3">
		<button
			class="bg-primary-500 text-white rounded-lg px-4 py-2 disabled:bg-gray-400 disabled:cursor-not-allowed"
			onclick={hdlSaveDraft}
			disabled={!!paper?.hubId && !canManageHub}
		>
			Save Draft
		</button>
		<button
			class="bg-primary-500 text-white rounded-lg px-4 py-2 disabled:bg-gray-400 disabled:cursor-not-allowed"
			onclick={openSendToReviewConfirm}
			disabled={(!!paper?.hubId && !canManageHub) || !hasEnoughReviewers}
		>
			Submit to Review
		</button>
	</div>
	<div></div>
</div>

{#if showSendToReviewConfirm}
	<div class="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4">
		<div
			class="w-full max-w-md rounded border border-slate-200 bg-white p-5 shadow-xl dark:border-surface-700 dark:bg-surface-900"
		>
			<h2 class="text-lg font-semibold text-slate-950 dark:text-surface-50">
				Confirm Review Start
			</h2>
			<p class="mt-3 text-sm text-slate-700 dark:text-surface-200">
				Once submitted to review, the paper enters the editorial workflow. Do you want to continue?
			</p>
			<p class="mt-2 text-sm font-semibold text-red-700 dark:text-red-300">
				This operation is irreversible.
			</p>
			<label
				class="mt-4 block text-sm font-medium text-slate-700 dark:text-surface-200"
				for="send-review-confirmation"
			>
				Type {SEND_TO_REVIEW_CONFIRMATION_WORD} to confirm
			</label>
			<input
				id="send-review-confirmation"
				class="mt-2 w-full rounded border border-slate-300 px-3 py-2 text-sm dark:border-surface-600"
				bind:value={sendToReviewConfirmation}
				autocomplete="off"
			/>
			<div class="mt-5 flex justify-end gap-2">
				<button
					class="rounded border border-slate-300 px-3 py-2 text-sm text-slate-700 dark:border-surface-600 dark:text-surface-200"
					onclick={() => {
						showSendToReviewConfirm = false;
						sendToReviewConfirmation = '';
					}}
				>
					Cancel
				</button>
				<button
					class="rounded bg-slate-900 px-3 py-2 text-sm font-semibold text-white disabled:bg-slate-400"
					disabled={sendToReviewConfirmation.trim() !== SEND_TO_REVIEW_CONFIRMATION_WORD}
					onclick={handleSavePaper}
				>
					Confirm
				</button>
			</div>
		</div>
	</div>
{/if}

{#if paper}
	<div class="container page max-w-[700px] p-4 m-auto">
		<h4 class="h4 px-4 text-primary-500 font font-semibold dark:text-primary-400">
			Reviewer Assignment
		</h4>
		<hr class="mt-2 mb-4 border-t-2!" />
		{#if requiresPaymentBeforeInviting}
			<div class="mb-4 rounded-lg border-l-4 border-amber-500 bg-amber-50 p-4 dark:bg-amber-950/40">
				<div class="flex gap-3">
					<Icon
						icon="mdi:credit-card-lock-outline"
						class="h-5 w-5 flex-shrink-0 text-amber-700 dark:text-amber-300"
					/>
					<div class="text-sm text-amber-900 dark:text-amber-100">
						<strong>Payment required before reviewer invitations</strong>
						<p class="mt-1">Payment must be completed before inviting reviewers for this paper.</p>
						<div class="mt-3">
							<button class="btn preset-filled-primary-500" onclick={goToPaymentHold}>
								<Icon icon="mdi:credit-card-fast-outline" class="size-5" />
								Proceed to Payment
							</button>
						</div>
					</div>
				</div>
			</div>
		{/if}
		{#if hasPaperPaymentCaptured}
			<div class="mb-4 rounded-lg border-l-4 border-green-500 bg-green-50 p-4 dark:bg-green-950/40">
				<div class="flex gap-3">
					<Icon
						icon="mdi:check-decagram-outline"
						class="h-5 w-5 flex-shrink-0 text-green-700 dark:text-green-300"
					/>
					<div class="text-sm text-green-900 dark:text-green-100">
						<strong>Payment already confirmed</strong>
						<p class="mt-1">
							The required paper payment is complete. You can proceed to invite reviewers.
						</p>
					</div>
				</div>
			</div>
		{/if}
		{#if paper.hubId}
			<div class="mb-4 rounded-lg border-l-4 border-blue-500 bg-blue-50 p-4 dark:bg-blue-950/40">
				<div class="flex gap-3">
					<Icon icon="mdi:information" class="h-5 w-5 flex-shrink-0 text-blue-600" />
					<div class="text-sm text-blue-900 dark:text-blue-100">
						<strong>Status: Reviewer Assignment (Hub)</strong>
						<p class="mt-1">
							This paper is linked to a hub. Reviewer assignment is handled by the hub manager or
							editor-in-chief.
						</p>
						{#if !canManageHub}
							<p class="mt-2 font-medium text-blue-950 dark:text-blue-100">
								Please wait for the hub manager or editor-in-chief to choose the reviewers.
							</p>
						{/if}
					</div>
				</div>
			</div>

			{#if isHubOwner && (paper as any)?.reviewRound === 2}
				<div
					class="mb-4 rounded-lg border-l-4 border-green-500 bg-green-50 p-4 dark:bg-green-950/40"
				>
					<div class="text-sm text-green-900 dark:text-green-100">
						<strong>Publication approval</strong>
						<p class="mt-1">
							The author requested permission to publish this paper. Approving will set the status
							to
							<b>published</b>.
						</p>
						<div class="mt-3 flex items-center gap-3">
							<button
								class="btn preset-filled-primary-500"
								disabled={isApprovingPublication}
								onclick={approvePublication}
							>
								{#if isApprovingPublication}
									Approving...
								{:else}
									Approve publication
								{/if}
							</button>
							{#if approvePublicationError}
								<span class="text-red-600 text-sm">{approvePublicationError}</span>
							{/if}
						</div>
					</div>
				</div>
			{/if}
		{/if}
		<PaperPreview {paper} user={$page.data.user} />

		<!-- Hub Selection Section -->
		{#if !paper?.hubId}
			<div class="mt-6 space-y-4">
				<div class="flex items-center gap-2">
					<label class="relative inline-flex items-center cursor-pointer">
						<input type="checkbox" bind:checked={isLinkedToHub} class="sr-only peer" />
						<div
							class="w-11 h-6 bg-gray-200 peer-focus:outline-none peer-focus:ring-4 peer-focus:ring-blue-300 dark:peer-focus:ring-blue-800 rounded-full peer dark:bg-gray-700 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all dark:border-gray-600 peer-checked:bg-blue-600"
						></div>
						<span class="ml-3 text-sm font-medium text-gray-900 dark:text-surface-50"
							>Link to Hub/Event</span
						>
					</label>
				</div>

				{#if isLinkedToHub}
					<div class="space-y-4">
						<h5 class="text-lg font-semibold">Available Hubs</h5>

						{#if isLoadingHubs}
							<div class="flex items-center justify-center p-4">
								<div
									class="animate-spin h-8 w-8 border-4 border-primary-500 border-t-transparent rounded-full"
								></div>
							</div>
						{:else if availableHubs.length === 0}
							<p class="text-gray-500 p-4 dark:text-surface-400">No available hubs found</p>
						{:else}
							<div class="grid grid-cols-1 md:grid-cols-2 gap-4">
								{#each availableHubs as hub}
									<button
										class="relative w-full h-48 rounded-xl overflow-hidden shadow-md hover:shadow-xl transition-all duration-200 transform hover:scale-[1.02] {selectedHub ===
										hub.id
											? 'ring-2 ring-primary-500'
											: ''}"
										onclick={() => (selectedHub = hub.id)}
									>
										<!-- Card image -->
										{#if hub.cardUrl}
											<img
												src={`/api/images/${hub.cardUrl}`}
												alt={`${hub.title} Card`}
												class="absolute w-full h-full object-cover"
											/>
										{:else}
											<div
												class="absolute w-full h-full bg-gradient-to-br from-primary-500 to-primary-700"
											></div>
										{/if}
										<!-- Gradient overlay -->
										<div
											class="absolute inset-0 bg-gradient-to-t from-black/80 via-black/40 to-transparent"
										></div>

										<!-- Content -->
										<div class="absolute inset-0 p-4 flex flex-col justify-between text-white">
											<div>
												<h3 class="text-xl font-bold mb-2">{hub.title}</h3>
												<div class="flex items-center gap-2">
													{#if hub.logoUrl}
														<img
															src={`/api/images/${hub.logoUrl}`}
															alt={`${hub.title} Logo`}
															class="w-8 h-8 rounded-full border-2 border-white shadow-lg object-cover"
														/>
													{/if}
													<span class="text-sm text-white/90">{hub.type}</span>
												</div>
											</div>

											{#if hub.description}
												<p class="text-sm text-white/80 line-clamp-2">{hub.description}</p>
											{/if}

											{#if selectedHub === hub.id}
												<div
													class="absolute top-2 right-2 bg-primary-500 text-white px-2 py-1 rounded-full text-sm"
												>
													Selected
												</div>
											{/if}
										</div>
									</button>
								{/each}
							</div>
						{/if}
					</div>
				{/if}
				{#if selectedHub}
					<div class="flex justify-end mt-4">
						<button
							class="bg-primary-500 text-white px-4 py-2 rounded-lg hover:bg-primary-600"
							onclick={confirmHubSelection}
						>
							Confirm Selection
						</button>
					</div>
				{/if}
			</div>
		{/if}

		<!-- Price -->
		<!-- <p>Amount</p>
		<div class="input-group input-group-divider grid-cols-[auto_1fr_auto]">
			<div class="input-group-shim">
				<Icon icon="material-symbols-light:attach-money-rounded" width="24" height="24" />
			</div>
			<input
				type="number"
				class="w-full p-2 border border-surface-300 rounded-lg dark:border-surface-600"
				bind:value={paper.price}
				placeholder="Amount"
			/>
			<select><option>USD</option></select>
		</div> -->

		<!-- Image Upload Section -->
		<!-- <div class="mt-4">
			<h5 class="text-lg font-semibold mb-2">Paper Images</h5>
			<div class="grid grid-cols-2 gap-4">
				<div class="border-2 border-dashed border-surface-300 rounded-lg p-4 dark:border-surface-600">
					<FileUpload
						name="paper-images"
						onFileChange={handleImageUpload}
						maxFiles={1}
						accept="image/*"
					>
						<button class="btn variant-filled">
							<span>Add Image</span>
						</button>
					</FileUpload>
				</div>

				{#if imageItems.length > 0}
					<div class="grid grid-cols-2 gap-2 mt-4">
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
		</div> -->

		{#if canEditReviewerAssignments}
			<!-- Peer Review Options -->
			<label for="peer_review" class="block mb-1">Peer Review Options</label>
			<select
				id="peer_review"
				name="peer_review"
				class="w-full p-2 border border-surface-300 rounded-lg dark:border-surface-600"
				bind:value={peer_review}
				disabled={requiresPaymentBeforeInviting}
			>
				<option value="" disabled selected>Select peer review option</option>
				<option value="open">Open</option>
				<option value="selected">Selected</option>
			</select>

			{#if peer_review === 'selected'}
				{#if requiresPaymentBeforeInviting}
					<div
						class="mt-3 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100"
					>
						Invitations are locked until payment is confirmed for this paper.
					</div>
				{/if}
				<!-- <AvailableReviewers {reviewers} {selectedReviewers} {toggleReviewerSelection} /> -->
				{#if !requiresPaymentBeforeInviting}
					<ReviewerModal
						paperId={paper.id}
						users={reviewerCandidates}
						assignedReviewers={selectedReviewers}
						onReviewerChange={(newList) => {
							selectedReviewers = newList;
							// Reload the invitations so the status below shows who was just invited.
							void invalidateAll();
						}}
					/>
				{/if}

				<!-- Invite Hub Reviewers (Only for hub owners) -->
				{#if !requiresPaymentBeforeInviting && canManageHub && paper.hubId && typeof paper.hubId === 'object'}
					<div class="mt-4">
						<PaperReviewerInvite
							paperId={paper.id}
							hubId={typeof paper.hubId === 'object'
								? paper.hubId._id || paper.hubId.id
								: paper.hubId}
							hubReviewers={reviewers as User[]}
							currentAssignedReviewers={paper.peer_review?.assignedReviewers?.map((r) =>
								typeof r === 'object' ? r._id || r.id : r
							) || []}
							currentPendingReviewers={data.pendingReviewerIds || []}
							reviewSlots={(paper.reviewSlots as {
								slotNumber: number;
								reviewerId: string | null;
								status: 'pending' | 'declined' | 'available' | 'occupied';
							}[]) || []}
							mainAuthorId={typeof paper.mainAuthor === 'object'
								? paper.mainAuthor._id || paper.mainAuthor.id
								: paper.mainAuthor}
							coAuthorIds={paper.coAuthors?.map((a) =>
								typeof a === 'object' ? a._id || a.id : a
							) || []}
							submittedById={typeof paper.submittedBy === 'object'
								? paper.submittedBy._id || paper.submittedBy.id
								: paper.submittedBy}
						/>
					</div>
				{/if}

				<!-- Reviewer Status Display -->
				<div class="mt-4 p-4 bg-surface-100 dark:bg-surface-700 rounded-lg">
					<h6 class="text-lg font-semibold mb-2">Reviewer Status</h6>
					<div class="grid grid-cols-3 gap-4 text-sm">
						<div class="text-center">
							<div class="text-2xl font-bold text-green-600">{acceptedReviewerCount}</div>
							<div class="text-green-600">Accepted</div>
						</div>
						<div class="text-center">
							<div class="text-2xl font-bold text-yellow-600">{invitationCounts.pending}</div>
							<div class="text-yellow-600">Pending</div>
						</div>
						<div class="text-center">
							<div class="text-2xl font-bold text-red-600">{invitationCounts.declined}</div>
							<div class="text-red-600">Declined</div>
						</div>
					</div>

					{#if reviewerInvitations.length > 0}
						<div class="mt-4">
							<p class="text-sm font-semibold">Invited reviewers</p>
							<ul class="mt-2 divide-y divide-surface-200 dark:divide-surface-600">
								{#each reviewerInvitations as invitation (invitation.reviewerId)}
									<li class="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
										<span class="min-w-0 break-words">{invitation.reviewerName}</span>
										<span class="flex items-center gap-2">
											{#if invitation.invitedAt}
												<span class="text-xs text-surface-600 dark:text-surface-300">
													Invited {new Date(invitation.invitedAt).toLocaleDateString()}
												</span>
											{/if}
											<span
												class="rounded-full px-2 py-0.5 text-xs font-medium {INVITATION_STATUS_CLASSES[
													invitation.status
												]}">{INVITATION_STATUS_LABELS[invitation.status]}</span
											>
										</span>
									</li>
								{/each}
							</ul>
						</div>
					{:else}
						<p class="mt-3 text-sm text-surface-600 dark:text-surface-300">
							No reviewers invited yet. Use "Manage Article Reviewers" to invite them.
						</p>
					{/if}

					{#if !hasEnoughReviewers}
						<div
							class="mt-3 p-2 bg-yellow-100 dark:bg-yellow-900/30 border border-yellow-300 rounded text-yellow-800 dark:text-yellow-200 text-sm dark:border-yellow-800"
						>
							⚠️ You need at least {minAcceptedReviewers} reviewer(s) to accept before submitting to
							review. Currently {acceptedReviewerCount}/{minAcceptedReviewers} accepted.
						</div>
					{:else}
						<div
							class="mt-3 p-2 bg-green-100 dark:bg-green-900/30 border border-green-300 rounded text-green-800 dark:text-green-200 text-sm dark:border-green-800"
						>
							✅ You have enough reviewers to submit for review!
						</div>
					{/if}
				</div>

				{#if paper.peer_review?.responses}
					<!-- Lista de Revisores Aceitos com Gerenciamento de Deadline -->
					{#if data.isHubOwner && paper.reviewers && paper.reviewers.length > 0}
						<div
							class="mt-4 p-4 bg-blue-50 dark:bg-blue-900/20 rounded-lg border-2 border-blue-500"
						>
							<h6 class="text-lg font-semibold mb-3 flex items-center gap-2">
								<Icon icon="mdi:account-check" class="size-5" />
								🎯 Manage Reviewer Deadlines (Admin Only)
							</h6>
							<p class="text-sm text-gray-600 dark:text-gray-400 mb-3">
								Set or update review deadlines for each accepted reviewer
							</p>
							<div class="space-y-3">
								{#each paper.reviewers as reviewer}
									{@const reviewerData =
										typeof reviewer === 'object'
											? reviewer
											: data.users?.find((u: User) => u.id === reviewer || u._id === reviewer)}
									{@const reviewerId =
										typeof reviewer === 'object' ? reviewer._id || reviewer.id : reviewer}
									{@const assignment = data.reviewAssignments?.find((a: any) => {
										const aReviewerId =
											typeof a.reviewerId === 'object'
												? a.reviewerId._id || a.reviewerId.id
												: a.reviewerId;
										return aReviewerId === reviewerId;
									})}

									{#if reviewerData}
										<div
											class="flex items-center justify-between p-3 bg-white dark:bg-surface-800 rounded border border-surface-200 dark:border-surface-700"
										>
											<div class="flex items-center gap-3">
												{#if reviewerData.profilePictureUrl}
													<img
														src={reviewerData.profilePictureUrl}
														alt={reviewerData.firstName}
														class="w-10 h-10 rounded-full"
													/>
												{:else}
													<div
														class="w-10 h-10 rounded-full bg-primary-500 flex items-center justify-center text-white font-bold"
													>
														{reviewerData.firstName?.[0]}{reviewerData.lastName?.[0]}
													</div>
												{/if}
												<div>
													<p class="font-semibold">
														{reviewerData.firstName}
														{reviewerData.lastName}
													</p>
													<p class="text-xs text-surface-600 dark:text-surface-400">
														{reviewerData.email}
													</p>
													{#if assignment?.deadline}
														{@const deadline = new Date(assignment.deadline)}
														{@const now = new Date()}
														{@const daysRemaining = Math.ceil(
															(deadline.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)
														)}
														<p
															class="text-xs mt-1 {daysRemaining > 0
																? 'text-green-600'
																: 'text-red-600'}"
														>
															<Icon icon="mdi:calendar-clock" class="inline size-3" />
															Deadline: {deadline.toLocaleDateString()}
															{daysRemaining > 0
																? `(${daysRemaining} days left)`
																: `(${Math.abs(daysRemaining)} days overdue)`}
														</p>
													{:else}
														<p class="text-xs mt-1 text-gray-500 dark:text-surface-400">
															No deadline set yet
														</p>
													{/if}
												</div>
											</div>
											<ManageReviewerDeadline
												paperId={paper.id}
												reviewer={reviewerData}
												currentDeadline={assignment?.deadline}
												reviewAssignmentId={assignment?._id || assignment?.id}
											/>
										</div>
									{/if}
								{/each}
							</div>
						</div>
					{/if}
				{/if}
			{/if}
		{:else if paper?.hubId}
			<div
				class="mt-6 rounded-lg border border-slate-200 bg-slate-50 p-5 text-sm text-slate-700 dark:border-surface-700 dark:bg-surface-900 dark:text-surface-200"
			>
				<p class="font-semibold text-slate-900 dark:text-surface-50">
					Reviewer assignment is locked
				</p>
				<p class="mt-1">
					This paper is attached to a hub. Only the hub manager or editor-in-chief can choose
					reviewers. Please wait for them to complete the assignment.
				</p>
			</div>
		{/if}
	</div>
{/if}
