import Notifications, { type INotification } from '$lib/db/models/Notification';
import Users from '$lib/db/models/User';
import { resolveUserIdentifiers } from '$lib/helpers/userIdentifiers';
import { start_mongo } from '$lib/db/mongooseConnection';
import { can } from '$lib/server/authorization/authorizationService';
import { hasReviewerCapability } from '$lib/server/authorization/reviewerCapability';
import { isSuperAdmin } from '$lib/server/authorization/superAdmin';
import type { LayoutServerLoad } from './$types';
import type { Notification } from '$lib/types/Notification'; // ajuste se necessário

await start_mongo();

export const load: LayoutServerLoad = async ({ locals }) => {
	const sessionUser = locals.user;

	if (!sessionUser) {
		return {
			user: sessionUser,
			notifications: [],
			canManageRbac: false,
			isSuperAdmin: false
		};
	}

	let user = sessionUser;
	try {
		const freshUser = await Users.findOne({ id: sessionUser.id })
			.select(
				'-password -refreshToken -resetPasswordTokenHash -resetPasswordExpiresAt -pendingEmailTokenHash -pendingEmailExpiresAt -orcidAccessToken -orcidRefreshToken'
			)
			.lean();

		if (freshUser) {
			user = {
				...sessionUser,
				...freshUser,
				id: freshUser.id || sessionUser.id
			};
		}
	} catch (error) {
		console.error('Error syncing user from the database in layout:', error);
	}

	let notifications: Notification[] = [];
	let canManageRbac = false;
	let isAuthor = false;
	let isReviewer = false;
	let isAdmin = false;
	// Drives only the visibility of the Administration nav entry. Every /admin page
	// and API re-checks server-side, so a stale or forged value grants nothing.
	let superAdmin = false;

	try {
		const { aliases: userAliases } = await resolveUserIdentifiers(user);
		const notificationQueryIds = userAliases.length > 0 ? userAliases : [user.id];

		const rawNotifications = await Notifications.find({ user: { $in: notificationQueryIds } })
			.sort({ createdAt: -1 })
			.lean<INotification>()
			.exec();

		notifications = rawNotifications.map(
			(n): Notification => ({
				_id: String(n._id),
				id: n.id,
				user: typeof n.user === 'string' ? n.user : String(n.user?._id ?? ''),
				type: n.type,
				title: n.title,
				content: n.content,
				relatedUser: n.relatedUser,
				relatedPaperId: n.relatedPaperId,
				relatedCommentId: n.relatedCommentId,
				relatedHubId: n.relatedHubId,
				relatedReviewId: n.relatedReviewId,
				actionUrl: n.actionUrl,
				metadata: n.metadata,
				isRead: n.isRead,
				priority: n.priority,
				expiresAt: n.expiresAt,
				createdAt: n.createdAt,
				updatedAt: n.updatedAt,
				readAt: n.readAt
			})
		);
	} catch (error) {
		console.error('Error fetching notifications:', error);
	}

	try {
		canManageRbac = await can(user, 'rbac.manage');
		isAdmin = canManageRbac;
		isAuthor = await can(user, 'paper.submit');
		isReviewer = await hasReviewerCapability(user);
		superAdmin = await isSuperAdmin(user);
	} catch (error) {
		console.error('Error resolving RBAC permission:', error);
	}

	return {
		user: {
			_id: user.id,
			username: user.username,
			email: user.email,
			bio: user.bio,
			id: user.id,
			firstName: user.firstName,
			lastName: user.lastName,
			country: user.country,
			dob: user.dob,
			darkMode: user.darkMode,
			roles: {
				author: isAuthor,
				reviewer: isReviewer,
				admin: isAdmin,
				editor: false
			},
			profilePictureUrl: user.profilePictureUrl,
			institution: user.institution,
			position: user.position,
			performanceReviews: {
				averageReviewDays: user.performanceReviews?.averageReviewDays ?? null,
				recommendations: user.performanceReviews?.recommendations ?? null,
				responseTime: user.performanceReviews?.responseTime ?? null,
				expertise: user.performanceReviews?.expertise ?? null
			},
			connections: user.connections ?? [],
			followers: user.followers ?? [],
			following: user.following ?? [],
			papers: user.papers ?? [],
			createdAt: user.createdAt,
			updatedAt: user.updatedAt
		},
		notifications,
		canManageRbac,
		isSuperAdmin: superAdmin
	};
};
