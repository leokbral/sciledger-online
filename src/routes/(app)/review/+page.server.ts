import Papers from '$lib/db/models/Paper';
import Users from '$lib/db/models/User';
import { PUBLIC_USER_FIELDS } from '$lib/server/users/userProjection';
import Reviews from '$lib/db/models/Review';
import PaperReviewInvitation from '$lib/db/models/PaperReviewInvitation';
import { start_mongo } from '$lib/db/mongo';
import { redirect } from '@sveltejs/kit';
import { sanitizePaper } from '$lib/helpers/sanitizePaper';
import { serializeReviewInvitations } from '$lib/server/reviewInvitations';
import { getMinAcceptedReviewers } from '$lib/server/reviewers/reviewerRequirementsConfig';
import { summarizeReviewerActivity } from '$lib/utils/reviewStats';
import {
	getEffectiveHubMemberForUser,
	resolveEffectiveHubRoles
} from '$lib/server/authorization/effectiveHubRoles';

interface ObjectId {
	toString(): string;
	constructor: { name: string };
}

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

function matchesUser(value: unknown, userId: string): boolean {
	return getIdAliases(value).includes(String(userId));
}

function sanitize(obj: unknown): unknown {
	if (obj === null || obj === undefined) {
		return obj;
	}

	if (Array.isArray(obj)) {
		return obj.map(sanitize);
	}

	if (obj && typeof obj === 'object') {
		if (obj.constructor?.name === 'ObjectId' && typeof (obj as ObjectId).toString === 'function') {
			return (obj as ObjectId).toString();
		}

		if (obj instanceof Date) {
			return obj.toISOString();
		}

		const clean: Record<string, unknown> = {};
		for (const key in obj) {
			if (Object.prototype.hasOwnProperty.call(obj, key)) {
				const value = (obj as Record<string, unknown>)[key];
				clean[key] = sanitize(value);
			}
		}
		return clean;
	}

	return obj;
}

export async function load({ locals }) {
	try {
		const user = locals.user;
		if (!user) throw redirect(302, '/login');

		await start_mongo();

		const fetchUsers = async () => {
			return await Users.find({}, PUBLIC_USER_FIELDS).lean().exec();
		};

		const fetchPapers = async () => {
			// Stays in the reviewers' pool until the platform minimum has accepted.
			const minAcceptedReviewers = getMinAcceptedReviewers();
			const ReviewQueue = (await import('$lib/db/models/ReviewQueue')).default;
			const acceptedReviews = await ReviewQueue.find({
				reviewer: user.id,
				status: 'accepted'
			})
				.lean()
				.exec();

			const acceptedPaperIds = acceptedReviews.map((review) => review.paperId);

			const papersRaw = await Papers.find({}, {})
				.populate('mainAuthor')
				.populate('coAuthors')
				.populate('correspondingAuthor')
				.populate('hubId')
				.lean()
				.exec();

			const normalizedPapers = papersRaw.map((paper: any) => {
				const peer_review = paper.peer_review
					? {
							reviewType: paper.peer_review.reviewType,
							assignedReviewers: paper.peer_review.assignedReviewers ?? [],
							responses: (paper.peer_review.responses ?? []).map((response: any) => ({
								reviewerId: response.reviewerId,
								status: response.status,
								responseDate: response.responseDate,
								_id: response._id?.toString?.()
							})),
							reviews: paper.peer_review.reviews ?? [],
							averageScore: paper.peer_review.averageScore ?? 0,
							reviewCount: paper.peer_review.reviewCount ?? 0,
							reviewStatus: paper.peer_review.reviewStatus ?? 'not_started'
						}
					: {
							reviewType: 'open',
							assignedReviewers: [],
							responses: [],
							reviews: [],
							averageScore: 0,
							reviewCount: 0,
							reviewStatus: 'not_started'
						};

				const hasAcceptedResponse = (peer_review.responses ?? []).some((response: any) => {
					return (
						matchesUser(response?.reviewerId, user.id) &&
						(response?.status === 'accepted' || response?.status === 'completed')
					);
				});

				return {
					...paper,
					peer_review,
					isAcceptedForReview: acceptedPaperIds.includes(paper.id) || hasAcceptedResponse
				};
			});

			const hubRoleContexts = new Map<string, any>();
			await Promise.all(
				normalizedPapers
					.map((paper: any) => paper.hubId)
					.filter((hub: any) => hub && typeof hub === 'object')
					.map(async (hub: any) => {
						const hubId = getIdAliases(hub)[0];
						if (!hubId || hubRoleContexts.has(hubId)) return;
						hubRoleContexts.set(hubId, await resolveEffectiveHubRoles(hub));
					})
			);

			const papersWithEffectiveRoles = normalizedPapers.map((paper: any) => {
				const hubId = getIdAliases(paper.hubId)[0];
				const effectiveRoles = hubId ? hubRoleContexts.get(hubId) : null;
				const member = getEffectiveHubMemberForUser(effectiveRoles, user);
				return {
					...paper,
					currentUserHubRole: member
						? {
								primaryRoleKey: member.primaryRoleKey,
								directRoleKeys: member.directRoleKeys,
								effectiveRoleKeys: member.effectiveRoleKeys,
								canReview: member.canReview,
								canAssignReviewers: member.canAssignReviewers,
								canManageMembers: member.canManageMembers,
								canManageRoles: member.canManageRoles
							}
						: null
				};
			});

			const filteredPapers = papersWithEffectiveRoles.filter((paper: any) => {
				try {
					const userId = user.id;
					const responses = paper.peer_review?.responses ?? [];
					const acceptedOrCompleted = responses.filter(
						(response: any) => response.status === 'accepted' || response.status === 'completed'
					);

					const isMainAuthor = matchesUser(paper.mainAuthor, userId);
					const isCorrespondingAuthor = matchesUser(paper.correspondingAuthor, userId);
					const isSubmitter = matchesUser(paper.submittedBy, userId);
					const isCoAuthor = (paper.coAuthors ?? []).some((author: any) =>
						matchesUser(author, userId)
					);
					const isPaperAuthor = isMainAuthor || isCorrespondingAuthor || isSubmitter || isCoAuthor;

					const isHubOwner = paper.currentUserHubRole?.primaryRoleKey === 'HubOwner';
					const isHubReviewer = paper.currentUserHubRole?.canReview === true;

					const isReviewer = acceptedOrCompleted.some((response: any) =>
						matchesUser(response.reviewerId, userId)
					);
					const hasAcceptedReview = paper.isAcceptedForReview === true;
					const hasCompleted = responses.some(
						(response: any) =>
							matchesUser(response.reviewerId, userId) && response.status === 'completed'
					);

					if (paper.status === 'in review' || paper.status === 'needing corrections') {
						return isReviewer || isHubReviewer || isHubOwner || hasAcceptedReview;
					}

					if (paper.status === 'published') {
						return hasCompleted;
					}

					if (paper.status === 'reviewer assignment') {
						return (
							!isPaperAuthor &&
							(acceptedOrCompleted.length < minAcceptedReviewers ||
								isReviewer ||
								isHubReviewer ||
								isHubOwner ||
								hasAcceptedReview)
						);
					}

					return false;
				} catch (err) {
					console.error('Error filtering paper:', paper?._id, err);
					return false;
				}
			});

			return filteredPapers.map(sanitizePaper);
		};

		const fetchReviews = async (reviewerId: string) => {
			return await Reviews.find({ reviewer: reviewerId }).lean().exec();
		};

		// Personal Statistics come from peer_review.responses: Review documents are created at
		// submission, so they carry no start date. One query and one pass give both figures.
		const fetchReviewerActivity = async () => {
			const reviewerIds = getIdAliases(user);
			const papers = await Papers.find(
				{
					'peer_review.responses': {
						$elemMatch: { reviewerId: { $in: reviewerIds }, status: 'completed' }
					}
				},
				{ 'peer_review.responses': 1 }
			)
				.lean()
				.exec();

			return summarizeReviewerActivity(papers, reviewerIds);
		};

		const fetchReviewInvitation = async () => {
			const reviewerAliases = getIdAliases(user);
			const invitations = await PaperReviewInvitation.find({
				$or: [{ reviewerId: { $in: reviewerAliases } }, { reviewer: { $in: reviewerAliases } }],
				status: { $ne: 'duplicate' }
			})
				.populate({
					path: 'paper',
					select: 'id title abstract hubId'
				})
				.populate({
					path: 'hubId',
					select: 'title type'
				})
				.sort({ createdAt: -1, invitedAt: -1 })
				.lean()
				.exec();

			return serializeReviewInvitations(invitations as any[]);
		};

		const fetchReviewerAssignments = async (reviewerId: string) => {
			const ReviewAssignment = (await import('$lib/db/models/ReviewAssignment')).default;
			const assignments = await ReviewAssignment.find({
				reviewerId,
				status: { $in: ['accepted', 'pending'] }
			})
				.lean()
				.exec();

			return assignments.map((assignment: any) => ({
				_id: assignment._id,
				id: assignment.id,
				paperId: assignment.paperId,
				reviewerId: assignment.reviewerId,
				status: assignment.status,
				deadline: assignment.deadline,
				hubId: assignment.hubId,
				assignedAt: assignment.assignedAt,
				acceptedAt: assignment.acceptedAt,
				updatedAt: assignment.updatedAt
			}));
		};

		return {
			users: sanitize(await fetchUsers()),
			papers: sanitize(await fetchPapers()),
			reviews: sanitize(await fetchReviews(user.id)),
			reviewerActivity: await fetchReviewerActivity(),
			user: sanitize(user),
			reviewerInvitations: sanitize(await fetchReviewInvitation()),
			reviewAssignments: sanitize(await fetchReviewerAssignments(user.id))
		};
	} catch (err) {
		console.error('Error loading review page:', err);
		throw err;
	}
}
