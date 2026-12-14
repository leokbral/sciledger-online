<script lang="ts">
	import SafeHtml from '$lib/components/SafeHtml/SafeHtml.svelte';
	import { goto } from '$app/navigation';
	import { onMount } from 'svelte';
	import type { PageData } from './$types';
	import type { Paper } from '$lib/types/Paper';
	import {
		openPaperPdfPreview,
		setupPaperHtmlPresentation
	} from '$lib/utils/paperHtmlPresentation';
	import { buildStandardPdfFilename, getPaperYear } from '$lib/utils/pdfFilename';

	interface Props {
		data: PageData;
	}

	let { data }: Props = $props();
	let paper = data.paper as unknown as Paper;
	const canFinalizePublication = data.canFinalizePublication === true;
	const paymentGate = (data as any).paymentGate ?? null;
	const requiresPublicationPayment = Boolean(paymentGate?.required && !paymentGate?.allowed);

	let expanded: Record<string, boolean> = $state({});
	let isApproving = $state(false);
	let isRejecting = $state(false);
	let actionError = $state('');
	let doi = $state('');
	let paperHtmlRoot: HTMLElement | null = null;

	function toggle(reviewId: string) {
		expanded[reviewId] = !expanded[reviewId];
	}

	function expandAll() {
		const reviews = ((paper as any)?.peer_review?.reviews ?? []) as any[];
		const next: Record<string, boolean> = {};
		for (const r of reviews) {
			const id = r?.id || r?._id;
			if (id) next[id] = true;
		}
		expanded = next;
	}

	function collapseAll() {
		expanded = {};
	}

	function recommendationLabel(rec: string) {
		const map: Record<string, string> = {
			accept_without_changes: 'Accept (no changes)',
			accept_with_minor_revisions: 'Accept (minor revisions)',
			major_revision: 'Major revision',
			reject: 'Decline'
		};
		return map[rec] || rec || '-';
	}

	function badgeClass(rec: string) {
		if (rec === 'accept_without_changes') return 'bg-green-100 text-green-800 border-green-200';
		if (rec === 'accept_with_minor_revisions')
			return 'bg-emerald-100 text-emerald-800 border-emerald-200';
		if (rec === 'major_revision') return 'bg-amber-100 text-amber-900 border-amber-200';
		if (rec === 'reject') return 'bg-red-100 text-red-800 border-red-200';
		return 'bg-slate-100 text-slate-700 border-slate-200';
	}

	function formatFileSize(bytes?: number): string {
		if (!bytes) return '';
		if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
		return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
	}

	function getReviewAttachmentUrl(attachment: any): string {
		return `/api/reviews/attachments/${encodeURIComponent(attachment.fileId || attachment.id)}`;
	}

	function reviewsByRound(roundNum: 1 | 2) {
		const list = ((paper as any)?.peer_review?.reviews ?? []) as any[];
		return list.filter((r: any) => {
			const rr = r?.reviewRound ?? r?.round;
			if (roundNum === 1) return rr === 1;
			return rr === 2 || rr === 3;
		});
	}

	async function approve() {
		if (requiresPublicationPayment) {
			await goto(`/publish/payment-hold?paperId=${(paper as any).id}`);
			return;
		}
		const trimmedDoi = doi?.trim();
		if (trimmedDoi && !/^10\.\S+\/\S+$/i.test(trimmedDoi)) {
			actionError = 'Invalid DOI format. Use pattern starting with 10.xxxx/xxxxx.';
			return;
		}
		const ok = confirm(`Approve this paper${trimmedDoi ? ` with DOI "${trimmedDoi}"` : ''}?`);
		if (!ok) return;
		isApproving = true;
		actionError = '';
		try {
			const resp = await fetch(`/api/papers/${(paper as any).id}/approve-publication`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ doi: trimmedDoi || undefined })
			});
			const result = await resp.json();
			if (!resp.ok) {
				actionError = result.error || 'Failed to approve publication';
				return;
			}
			await goto(`/publish/published/${(paper as any).id}`);
		} catch (e) {
			console.error(e);
			actionError = 'Network error. Please try again.';
		} finally {
			isApproving = false;
		}
	}

	async function reject() {
		const ok = confirm('Decline publication and send the paper back to author corrections?');
		if (!ok) return;
		isRejecting = true;
		actionError = '';
		try {
			const resp = await fetch(`/api/papers/${(paper as any).id}/reject-publication`, {
				method: 'POST'
			});
			const result = await resp.json();
			if (!resp.ok) {
				actionError = result.error || 'Failed to reject publication';
				return;
			}
			await goto(`/publish/reviewer-assignment/${(paper as any).id}`);
		} catch (e) {
			console.error(e);
			actionError = 'Network error. Please try again.';
		} finally {
			isRejecting = false;
		}
	}

	function resolvePrintFilename(): string {
		const paperData = (paper ?? {}) as any;
		const authorLastName =
			paperData?.correspondingAuthor?.lastName ?? paperData?.mainAuthor?.lastName ?? '';
		const hubTitle =
			(typeof paperData?.hubId === 'object' ? paperData?.hubId?.title : null) ?? 'SciLedger';

		return buildStandardPdfFilename({
			authorLastName,
			journalTitle: hubTitle,
			year: getPaperYear(paperData?.createdAt)
		});
	}

	function handleDownloadHtmlPdf() {
		if (!paperHtmlRoot) return;

		const opened = openPaperPdfPreview(
			paperHtmlRoot,
			(paper as any)?.title ?? 'paper',
			resolvePrintFilename()
		);
		if (!opened) {
			alert('Allow pop-ups in the browser to generate the PDF preview.');
		}
	}

	onMount(() => {
		if (!paperHtmlRoot) return;
		return setupPaperHtmlPresentation(paperHtmlRoot);
	});
</script>

<div class="mx-auto max-w-7xl px-3 md:px-6 py-6">
	<div class="mb-6 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
		<div>
			<h1 class="text-2xl md:text-3xl font-semibold text-slate-900 dark:text-surface-50">
				Publication approval
			</h1>
			<p class="mt-1 text-slate-600 dark:text-surface-300">
				Review the article + peer reviews, then approve or reject publication.
			</p>
		</div>

		<div class="flex flex-wrap items-center gap-2">
			<div class="flex flex-col gap-1 text-sm">
				<label for="doi-input" class="font-medium text-slate-700 dark:text-surface-200"
					>DOI (optional)</label
				>
				<input
					id="doi-input"
					type="text"
					class="w-52 rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-800 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-200 dark:border-surface-700 dark:text-surface-100"
					placeholder="10.xxxx/xxxxx"
					bind:value={doi}
				/>
			</div>
			<button
				class="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 hover:bg-slate-50 dark:border-surface-700 dark:bg-surface-900 dark:text-surface-200 dark:hover:bg-surface-900"
				onclick={() => goto('/publish/reviewer-assignment/' + (paper as any).id)}
			>
				Back
			</button>
			<button
				class="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 hover:bg-slate-50 dark:border-surface-700 dark:bg-surface-900 dark:text-surface-200 dark:hover:bg-surface-900"
				onclick={expandAll}
			>
				Expand all reviews
			</button>
			<button
				class="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 hover:bg-slate-50 dark:border-surface-700 dark:bg-surface-900 dark:text-surface-200 dark:hover:bg-surface-900"
				onclick={collapseAll}
			>
				Collapse all
			</button>
			{#if canFinalizePublication}
				{#if requiresPublicationPayment}
					<button
						class="rounded-lg bg-primary-600 px-4 py-2 text-sm font-medium text-white hover:bg-primary-700"
						onclick={() => goto(`/publish/payment-hold?paperId=${(paper as any).id}`)}
					>
						Pay publication fee
					</button>
				{/if}
				<button
					class="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
					disabled={isApproving || isRejecting || requiresPublicationPayment}
					onclick={approve}
				>
					{isApproving ? 'Approving...' : 'Approve'}
				</button>
				<button
					class="rounded-lg bg-rose-600 px-4 py-2 text-sm font-medium text-white hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-60"
					disabled={isApproving || isRejecting}
					onclick={reject}
				>
					{isRejecting ? 'Declining...' : 'Decline'}
				</button>
			{/if}
		</div>
	</div>

	{#if !canFinalizePublication}
		<div
			class="mb-6 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100"
		>
			You can review all publication data, but only the hub owner can approve or reject the final
			publication.
		</div>
	{/if}

	{#if requiresPublicationPayment}
		<div
			class="mb-6 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100"
		>
			Publication payment is required before this paper can be published.
		</div>
	{/if}

	{#if actionError}
		<div
			class="mb-6 rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200"
		>
			{actionError}
		</div>
	{/if}

	<div class="grid grid-cols-1 gap-6 lg:grid-cols-12">
		<section class="lg:col-span-7">
			<div
				class="paper-line-numbered-root rounded-xl border border-slate-200 bg-white shadow-sm dark:border-surface-700 dark:bg-surface-900"
				bind:this={paperHtmlRoot}
			>
				<div class="border-b border-slate-100 p-4 md:p-6 dark:border-surface-800">
					<div class="paper-line-number-exempt mb-4 flex justify-end">
						<button
							type="button"
							class="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-surface-600 dark:bg-surface-900 dark:text-surface-200 dark:hover:bg-surface-900"
							onclick={handleDownloadHtmlPdf}
						>
							Print / Save PDF
						</button>
					</div>
					<h2
						class="paper-line-numbered-block paper-export-title text-xl font-semibold text-slate-900 dark:text-surface-50"
					>
						<SafeHtml html={(paper as any)?.title || ''} mode="inline" />
					</h2>
					<div class="paper-line-number-exempt paper-export-badges mt-2 flex flex-wrap gap-2">
						<span
							class="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs text-slate-700 dark:border-surface-700 dark:bg-surface-900 dark:text-surface-200"
						>
							Status: {(paper as any).status}
						</span>
						<span
							class="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs text-slate-700 dark:border-surface-700 dark:bg-surface-900 dark:text-surface-200"
						>
							Round: {(paper as any).reviewRound}
						</span>
						{#if (paper as any)?.hubId?.title}
							<span
								class="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs text-slate-700 dark:border-surface-700 dark:bg-surface-900 dark:text-surface-200"
							>
								Hub: {(paper as any).hubId.title}
							</span>
						{/if}
					</div>
				</div>

				<div class="p-4 md:p-6">
					<h3
						class="paper-line-numbered-block paper-export-label text-sm font-semibold text-slate-800 dark:text-surface-100"
					>
						Abstract
					</h3>
					<div
						class="paper-line-numbered-block paper-export-abstract paper-content mt-2 prose max-w-none text-slate-800 dark:text-surface-100 dark:prose-invert"
					>
						<SafeHtml html={(paper as any)?.abstract || ''} />
					</div>

					<h3
						class="paper-line-numbered-block paper-export-label mt-6 text-sm font-semibold text-slate-800 dark:text-surface-100"
					>
						Full article
					</h3>
					<div
						class="paper-line-numbered-block paper-export-content paper-content mt-2 prose max-w-none text-slate-800 dark:text-surface-100 dark:prose-invert"
					>
						<SafeHtml html={(paper as any)?.content || ''} />
					</div>
				</div>
			</div>
		</section>

		<section class="lg:col-span-5">
			<div
				class="rounded-xl border border-slate-200 bg-white p-4 shadow-sm md:p-6 dark:border-surface-700 dark:bg-surface-900"
			>
				<h3 class="mb-4 text-base font-semibold text-slate-900 dark:text-surface-50">
					Peer reviews
				</h3>
				<div class="space-y-6">
					{#if reviewsByRound(1).length}
						<h4 class="text-sm font-semibold text-slate-700 dark:text-surface-200">Round 1</h4>
						<div class="space-y-3">
							{#each reviewsByRound(1) as review, idx1 (review.id || review._id || `r1-${idx1}`)}
								{@const rid = review.id || review._id || `r1-${idx1}`}
								<div
									class="overflow-hidden rounded-lg border border-slate-200 dark:border-surface-700"
								>
									<button
										class="flex w-full items-center justify-between gap-3 bg-slate-50 px-4 py-3 text-left hover:bg-slate-100 dark:bg-surface-900 dark:hover:bg-surface-800"
										onclick={() => toggle(rid)}
									>
										<div class="min-w-0">
											<div class="flex flex-wrap items-center gap-2">
												<span class="font-medium text-slate-900 dark:text-surface-50"
													>{review?.reviewerId?.firstName} {review?.reviewerId?.lastName}</span
												>
												<span
													class={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs ${badgeClass(review?.recommendation)}`}
													>{recommendationLabel(review?.recommendation)}</span
												>
												<span class="text-xs text-slate-600 dark:text-surface-300"
													>Avg: {review?.averageScore ?? '-'} | Weighted: {review?.weightedScore ??
														'-'}</span
												>
											</div>
										</div>
										<span class="text-sm text-slate-500 dark:text-surface-400"
											>{expanded[rid] ? '-' : '+'}</span
										>
									</button>
									{#if expanded[rid]}
										<div class="bg-white px-4 py-4 dark:bg-surface-900">
											<div class="grid grid-cols-1 gap-4 md:grid-cols-2">
												<div>
													<h5 class="text-sm font-semibold text-slate-800 dark:text-surface-100">
														Strengths
													</h5>
													<p
														class="mt-1 whitespace-pre-wrap text-sm text-slate-700 dark:text-surface-200"
													>
														{review?.qualitativeEvaluation?.strengths || '-'}
													</p>
												</div>
												<div>
													<h5 class="text-sm font-semibold text-slate-800 dark:text-surface-100">
														Weaknesses
													</h5>
													<p
														class="mt-1 whitespace-pre-wrap text-sm text-slate-700 dark:text-surface-200"
													>
														{review?.qualitativeEvaluation?.weaknesses || '-'}
													</p>
												</div>
											</div>
											{#if review?.reviewAttachment}
												<div
													class="mt-4 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm dark:border-blue-800 dark:bg-blue-950/40"
												>
													<h5 class="font-semibold text-slate-800 dark:text-surface-100">
														Attached Review File
													</h5>
													<a
														class="mt-1 inline-block font-medium text-blue-700 underline hover:text-blue-900 dark:text-blue-300 dark:hover:text-blue-100"
														href={getReviewAttachmentUrl(review.reviewAttachment)}
														target="_blank"
														rel="noreferrer"
													>
														{review.reviewAttachment.filename}
														{#if review.reviewAttachment.fileSize}
															({formatFileSize(review.reviewAttachment.fileSize)})
														{/if}
													</a>
												</div>
											{/if}
											<div class="mt-4">
												<h5 class="text-sm font-semibold text-slate-800 dark:text-surface-100">
													Scores
												</h5>
												<div class="mt-2 grid grid-cols-2 gap-2 text-sm">
													{#each Object.entries(review?.quantitativeEvaluation ?? {}) as [k, v] (k)}
														<div
															class="flex items-center justify-between rounded-md border border-slate-200 bg-slate-50 px-3 py-2 dark:border-surface-700 dark:bg-surface-900"
														>
															<span class="capitalize text-slate-700 dark:text-surface-200"
																>{k}</span
															>
															<span class="font-medium text-slate-900 dark:text-surface-50"
																>{v}</span
															>
														</div>
													{/each}
												</div>
											</div>
										</div>
									{/if}
								</div>
							{/each}
						</div>
					{/if}

					{#if reviewsByRound(2).length}
						<h4 class="text-sm font-semibold text-slate-700 dark:text-surface-200">Round 2</h4>
						<div class="space-y-3">
							{#each reviewsByRound(2) as review, idx2 (review.id || review._id || `r2-${idx2}`)}
								{@const rid = review.id || review._id || `r2-${idx2}`}
								<div
									class="overflow-hidden rounded-lg border border-slate-200 dark:border-surface-700"
								>
									<button
										class="flex w-full items-center justify-between gap-3 bg-slate-50 px-4 py-3 text-left hover:bg-slate-100 dark:bg-surface-900 dark:hover:bg-surface-800"
										onclick={() => toggle(rid)}
									>
										<div class="min-w-0">
											<div class="flex flex-wrap items-center gap-2">
												<span class="font-medium text-slate-900 dark:text-surface-50"
													>{review?.reviewerId?.firstName} {review?.reviewerId?.lastName}</span
												>
												<span
													class={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs ${badgeClass(review?.recommendation)}`}
													>{recommendationLabel(review?.recommendation)}</span
												>
												<span class="text-xs text-slate-600 dark:text-surface-300"
													>Avg: {review?.averageScore ?? '-'} | Weighted: {review?.weightedScore ??
														'-'}</span
												>
											</div>
										</div>
										<span class="text-sm text-slate-500 dark:text-surface-400"
											>{expanded[rid] ? '-' : '+'}</span
										>
									</button>
									{#if expanded[rid]}
										<div class="bg-white px-4 py-4 dark:bg-surface-900">
											<div class="grid grid-cols-1 gap-4 md:grid-cols-2">
												<div>
													<h5 class="text-sm font-semibold text-slate-800 dark:text-surface-100">
														Strengths
													</h5>
													<p
														class="mt-1 whitespace-pre-wrap text-sm text-slate-700 dark:text-surface-200"
													>
														{review?.qualitativeEvaluation?.strengths || '-'}
													</p>
												</div>
												<div>
													<h5 class="text-sm font-semibold text-slate-800 dark:text-surface-100">
														Weaknesses
													</h5>
													<p
														class="mt-1 whitespace-pre-wrap text-sm text-slate-700 dark:text-surface-200"
													>
														{review?.qualitativeEvaluation?.weaknesses || '-'}
													</p>
												</div>
											</div>
											{#if review?.reviewAttachment}
												<div
													class="mt-4 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm dark:border-blue-800 dark:bg-blue-950/40"
												>
													<h5 class="font-semibold text-slate-800 dark:text-surface-100">
														Attached Review File
													</h5>
													<a
														class="mt-1 inline-block font-medium text-blue-700 underline hover:text-blue-900 dark:text-blue-300 dark:hover:text-blue-100"
														href={getReviewAttachmentUrl(review.reviewAttachment)}
														target="_blank"
														rel="noreferrer"
													>
														{review.reviewAttachment.filename}
														{#if review.reviewAttachment.fileSize}
															({formatFileSize(review.reviewAttachment.fileSize)})
														{/if}
													</a>
												</div>
											{/if}
											<div class="mt-4">
												<h5 class="text-sm font-semibold text-slate-800 dark:text-surface-100">
													Scores
												</h5>
												<div class="mt-2 grid grid-cols-2 gap-2 text-sm">
													{#each Object.entries(review?.quantitativeEvaluation ?? {}) as [k, v] (k)}
														<div
															class="flex items-center justify-between rounded-md border border-slate-200 bg-slate-50 px-3 py-2 dark:border-surface-700 dark:bg-surface-900"
														>
															<span class="capitalize text-slate-700 dark:text-surface-200"
																>{k}</span
															>
															<span class="font-medium text-slate-900 dark:text-surface-50"
																>{v}</span
															>
														</div>
													{/each}
												</div>
											</div>
										</div>
									{/if}
								</div>
							{/each}
						</div>
					{/if}

					{#if !reviewsByRound(1).length && !reviewsByRound(2).length}
						<div class="text-sm text-slate-600 dark:text-surface-300">No reviews found.</div>
					{/if}
				</div>
			</div>
		</section>
	</div>
</div>
