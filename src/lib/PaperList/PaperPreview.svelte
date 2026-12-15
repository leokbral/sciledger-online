<script lang="ts">
	import SafeHtml from '$lib/components/SafeHtml/SafeHtml.svelte';
	import { enhance } from '$app/forms';
	import type { Paper } from '$lib/types/Paper';
	import type { User } from '$lib/types/User';
	import { getInitials } from '$lib/utils/GetInitials';
	import { Avatar, Rating } from '@skeletonlabs/skeleton-svelte';
	import CorrectionProgressBar from '$lib/components/CorrectionProgressBar/CorrectionProgressBar.svelte';

	interface Props {
		paper: Paper;
		user?: User | null;
		showReadMore?: boolean;
		readMoreHref?: string;
	}

	let { paper, user, showReadMore = true, readMoreHref }: Props = $props();
	let starValue = $state(2);
	// export let paper: Paper;
	// export let user;

	function getIdAliases(value: unknown): string[] {
		if (!value) return [];

		if (typeof value === 'string') {
			return [String(value)];
		}

		if (typeof value !== 'object') {
			return [];
		}

		const candidate = value as {
			id?: unknown;
			_id?: unknown;
			toString?: () => string;
		};

		const aliases = [candidate.id, candidate._id].filter(Boolean).map((alias) => String(alias));

		const stringified = candidate.toString?.();
		if (stringified && stringified !== '[object Object]') {
			aliases.push(String(stringified));
		}

		return Array.from(new Set(aliases));
	}

	function matchesCurrentUser(value: unknown): boolean {
		if (!user) return false;

		const userAliases = new Set(getIdAliases(user));
		return getIdAliases(value).some((alias) => userAliases.has(alias));
	}

	function hasReviewerAccess(paper: Paper): boolean {
		if ((paper as any).currentUserHubRole?.canReview === true) {
			return true;
		}

		if (paper.isAcceptedForReview) {
			return true;
		}

		const hasAcceptedResponse = (paper.peer_review?.responses ?? []).some((response: any) => {
			return (
				(response?.status === 'accepted' || response?.status === 'completed') &&
				matchesCurrentUser(response?.reviewerId)
			);
		});

		if (hasAcceptedResponse) {
			return true;
		}

		if ((paper.reviewers ?? []).some((reviewer) => matchesCurrentUser(reviewer))) {
			return true;
		}

		if (
			(paper.peer_review?.assignedReviewers ?? []).some((reviewer) => matchesCurrentUser(reviewer))
		) {
			return true;
		}

		return false;
	}

	function isPaperAuthor(paper: Paper): boolean {
		if (!user) return false;

		if (matchesCurrentUser(paper?.mainAuthor)) return true;
		if (matchesCurrentUser((paper as any)?.correspondingAuthor)) return true;
		if (matchesCurrentUser((paper as any)?.submittedBy)) return true;

		return Array.isArray((paper as any)?.coAuthors)
			? (paper as any).coAuthors.some((author: unknown) => matchesCurrentUser(author))
			: false;
	}

	function getReadMoreHref() {
		if (readMoreHref) {
			return readMoreHref;
		}

		const slug = paper?.id || paper?._id || '';
		if (!slug) {
			return '#';
		}

		if (
			isPaperAuthor(paper) &&
			(paper.status === 'needing corrections' || paper.status === 'under correction')
		) {
			return `/publish/corrections/${slug}`;
		}

		if (hasReviewerAccess(paper)) {
			if (paper.status === 'in review') {
				return `/review/inreview/${slug}`;
			}

			if (paper.status === 'needing corrections' || paper.status === 'under correction') {
				return `/review/correction/${slug}`;
			}
		}

		return `/articles/${slug}`;
	}
</script>

<div class="flex flex-col gap-3">
	<div class="flex gap-3 items-center">
		<div class="min-w-0">
			<div class="flex gap-3 items-center">
				<!-- <a href="/profile/{paper.mainAuthor?.username}"> -->
				<div class="flex flex-wrap gap-x-3 gap-y-2 items-center">
					{#if paper.mainAuthor?.profilePictureUrl}
						<Avatar
							src={paper.mainAuthor.profilePictureUrl}
							name={`${paper.mainAuthor.firstName} ${paper.mainAuthor.lastName}`}
							size="w-9"
						/>
					{:else if paper.mainAuthor?.firstName && paper.mainAuthor?.lastName}
						<div
							class="w-9 h-9 flex items-center justify-center bg-gray-300 text-white rounded-full dark:bg-surface-800"
						>
							<span class="text-xs font-bold text-gray-600 dark:text-surface-200">
								{getInitials(paper.mainAuthor.firstName, paper.mainAuthor.lastName)}</span
							>
						</div>
					{:else}
						<div
							class="w-9 h-9 flex items-center justify-center bg-gray-300 text-white rounded-full dark:bg-surface-800"
						>
							<span class="text-sm font-bold text-gray-600 dark:text-surface-200">N/A</span>
						</div>
					{/if}
					<div class="flex min-w-0 items-center">
						<a
							class="text-primary-500 break-words dark:text-primary-400"
							href="/profile/{paper.mainAuthor?.username}"
						>
							{paper.mainAuthor.firstName}
							{paper.mainAuthor.lastName}
						</a>
					</div>

					<!-- Coautores -->
					{#each paper.coAuthors as ca}
						<div class="flex min-w-0 items-center gap-2">
							{#if ca.profilePictureUrl}
								<Avatar
									src={ca.profilePictureUrl}
									name={`${ca.firstName} ${ca.lastName}`}
									size="w-9"
								/>
							{:else if ca.firstName && ca.lastName}
								<div
									class="w-9 h-9 flex items-center justify-center bg-gray-300 text-white rounded-full dark:bg-surface-800"
								>
									<span class="text-xs font-bold text-gray-600 dark:text-surface-200">
										{getInitials(ca.firstName, ca.lastName)}
									</span>
								</div>
							{:else}
								<div
									class="w-9 h-9 flex items-center justify-center bg-gray-300 text-white rounded-full dark:bg-surface-800"
								>
									<span class="text-sm font-bold text-gray-600 dark:text-surface-200">N/A</span>
								</div>
							{/if}
							<div class="flex items-center">
								<a
									class="text-primary-500 break-words dark:text-primary-400"
									href="/profile/{ca.username}"
								>
									{ca.firstName}
									{ca.lastName}
								</a>
							</div>
						</div>
					{/each}
				</div>
				<!-- </a> -->
			</div>
			<span class="text-xs">{new Date(paper.createdAt).toDateString()}</span>
		</div>
		{#if user}
			<form
				method="POST"
				action="/articles/{paper.id}?/toggleFavorite"
				use:enhance={({ formElement }) => {
					// optimistic UI
					// if (paper.favorited) {
					// 	paper.favorited = false;
					// 	paper.favoritesCount -= 1;
					// } else {
					// 	paper.favorited = true;
					// 	paper.favoritesCount += 1;
					// }

					const button = formElement.querySelector('button');
					if (button) button.disabled = true;

					return ({ result, update }) => {
						if (button) button.disabled = false;
						if (result.type === 'error') update();
					};
				}}
				class="pull-xs-right"
			>
				<!-- <input hidden type="checkbox" name="favorited" checked={paper.favorited} />
				<button class="btn btn-sm {paper.favorited ? 'btn-primary' : 'btn-outline-primary'}">
					<i class="ion-heart" />
					{paper.favoritesCount}
				</button> -->
			</form>
		{/if}
	</div>

	<!-- <img
		src={paper.paperPictures ? paper.paperPictures[0] : ''}
		alt="Post"
		class="w-full h-48 object-cover rounded-sm"
	/> -->
	<img
		src={paper.paperPictures?.[0] ? `/api/images/${paper.paperPictures[0]}` : ''}
		alt="Post"
		class="w-full h-48 object-cover rounded-sm"
	/>

	<h4 class="h4 font-bold"><SafeHtml html={paper.title} mode="inline" /></h4>
	<p><SafeHtml html={paper.abstract} /></p>
	<div class="flex justify-between my-3">
		{#if showReadMore}
			<span class="text-xs"
				><a data-sveltekit-reload href={getReadMoreHref()} class="flex flex-col gap-2"
					>Read more...</a
				></span
			>
		{:else}
			<div></div>
		{/if}
		<div class="tag-list flex min-w-0 flex-wrap justify-end gap-1">
			{#each paper.keywords as tag}
				<span class="badge preset-outlined-primary-500 text-primary-500 dark:text-primary-400"
					><a href="/?tag={tag}">{tag}</a></span
				>
			{/each}
		</div>
	</div>
</div>

<!-- Barra de Progresso (apenas para papers em revisão ou correção) -->
{#if paper.status === 'in review' || paper.status === 'needing corrections'}
	<div class="my-4">
		<CorrectionProgressBar {paper} currentUser={user ?? undefined} showDetails={false} size="sm" />
	</div>
{/if}

<div class="">
	<Rating value={starValue} allowHalf readOnly></Rating>
</div>
<hr class="border-t-1! mb-6 mt-1" />
