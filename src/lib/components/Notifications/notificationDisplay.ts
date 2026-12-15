import type { Notification } from '$lib/types/Notification';

export type NotificationTone = 'primary' | 'success' | 'warning' | 'error' | 'neutral';

interface TypeMeta {
	icon: string;
	tone: NotificationTone;
}

const TYPE_META: Record<string, TypeMeta> = {
	invitation: { icon: 'mdi:email-outline', tone: 'primary' },
	hub_invitation: { icon: 'mdi:hub-outline', tone: 'primary' },
	comment: { icon: 'mdi:comment-text-outline', tone: 'primary' },
	mention: { icon: 'mdi:at', tone: 'primary' },
	connection_request: { icon: 'mdi:account-plus-outline', tone: 'primary' },
	follow: { icon: 'mdi:account-heart-outline', tone: 'primary' },
	paper_submitted: { icon: 'mdi:file-document-outline', tone: 'primary' },
	paper_pending_review: { icon: 'mdi:clock-outline', tone: 'warning' },
	hub_paper_pending: { icon: 'mdi:clock-outline', tone: 'warning' },
	standalone_paper_pending: { icon: 'mdi:file-clock-outline', tone: 'warning' },
	paper_accepted: { icon: 'mdi:check-circle-outline', tone: 'success' },
	paper_accepted_for_review: { icon: 'mdi:check-circle-outline', tone: 'success' },
	paper_published: { icon: 'mdi:book-open-variant', tone: 'success' },
	paper_final_acceptance: { icon: 'mdi:trophy-outline', tone: 'success' },
	paper_rejected: { icon: 'mdi:close-circle-outline', tone: 'error' },
	paper_final_rejection: { icon: 'mdi:close-circle-outline', tone: 'error' },
	paper_needs_corrections: { icon: 'mdi:pencil-outline', tone: 'warning' },
	corrections_submitted: { icon: 'mdi:pencil-circle-outline', tone: 'primary' },
	paper_status_changed: { icon: 'mdi:swap-horizontal', tone: 'neutral' },
	paper_phase_changed: { icon: 'mdi:swap-horizontal', tone: 'neutral' },
	review_request: { icon: 'mdi:clipboard-text-outline', tone: 'primary' },
	review_submitted: { icon: 'mdi:clipboard-check-outline', tone: 'success' },
	review_completed: { icon: 'mdi:clipboard-check-outline', tone: 'success' },
	all_reviews_completed: { icon: 'mdi:clipboard-check-multiple-outline', tone: 'success' },
	reviewer_assigned: { icon: 'mdi:account-arrow-right-outline', tone: 'primary' },
	reviewer_accepted_review: { icon: 'mdi:account-check-outline', tone: 'success' },
	reviewer_accepted_assignment: { icon: 'mdi:account-check-outline', tone: 'success' },
	hub_reviewer_accepted: { icon: 'mdi:account-check-outline', tone: 'success' },
	reviewer_declined_review: { icon: 'mdi:account-remove-outline', tone: 'error' },
	reviewer_declined_assignment: { icon: 'mdi:account-remove-outline', tone: 'error' },
	hub_reviewer_declined: { icon: 'mdi:account-cancel-outline', tone: 'neutral' },
	invitation_cancelled: { icon: 'mdi:close-circle-outline', tone: 'neutral' },
	system: { icon: 'mdi:information-outline', tone: 'neutral' }
};

const DEFAULT_META: TypeMeta = { icon: 'mdi:bell-outline', tone: 'neutral' };

/** Icon chip colors per tone, readable in light and dark mode. */
export const TONE_CHIP_CLASSES: Record<NotificationTone, string> = {
	primary: 'bg-primary-50 text-primary-600 dark:bg-primary-500/15 dark:text-primary-300',
	success: 'bg-success-50 text-success-600 dark:bg-success-500/15 dark:text-success-300',
	warning: 'bg-warning-50 text-warning-800 dark:bg-warning-500/15 dark:text-warning-300',
	error: 'bg-error-50 text-error-600 dark:bg-error-500/15 dark:text-error-300',
	neutral: 'bg-surface-100 text-surface-600 dark:bg-surface-800 dark:text-surface-300'
};

export function getNotificationMeta(type: string): TypeMeta {
	return TYPE_META[type] ?? DEFAULT_META;
}

/** 'paper_final_acceptance' -> 'Paper final acceptance' */
export function formatNotificationType(type: string): string {
	const label = type.replace(/_/g, ' ').trim();
	return label.charAt(0).toUpperCase() + label.slice(1);
}

const shortDate = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
const shortDateWithYear = new Intl.DateTimeFormat('en-US', {
	month: 'short',
	day: 'numeric',
	year: 'numeric'
});

/** Compact relative time: "Just now", "5m ago", "3h ago", "2d ago", then "Mar 4". */
export function formatRelativeTime(value: Date | string, now: Date = new Date()): string {
	const date = new Date(value);
	const diff = now.getTime() - date.getTime();
	const minutes = Math.floor(diff / 60_000);
	if (minutes < 1) return 'Just now';
	if (minutes < 60) return `${minutes}m ago`;
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return `${hours}h ago`;
	const days = Math.floor(hours / 24);
	if (days < 7) return `${days}d ago`;
	return date.getFullYear() === now.getFullYear()
		? shortDate.format(date)
		: shortDateWithYear.format(date);
}

export type NotificationGroupLabel = 'Today' | 'Yesterday' | 'This week' | 'Earlier';

export interface NotificationGroup {
	label: NotificationGroupLabel;
	items: Notification[];
}

/** Groups notifications (already sorted newest first) by calendar recency. */
export function groupNotificationsByDay(
	notifications: Notification[],
	now: Date = new Date()
): NotificationGroup[] {
	const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
	const day = 86_400_000;
	const groups: NotificationGroup[] = [
		{ label: 'Today', items: [] },
		{ label: 'Yesterday', items: [] },
		{ label: 'This week', items: [] },
		{ label: 'Earlier', items: [] }
	];

	for (const notification of notifications) {
		const time = new Date(notification.createdAt).getTime();
		if (time >= startOfToday) groups[0].items.push(notification);
		else if (time >= startOfToday - day) groups[1].items.push(notification);
		else if (time >= startOfToday - 6 * day) groups[2].items.push(notification);
		else groups[3].items.push(notification);
	}

	return groups.filter((group) => group.items.length > 0);
}

/** Where a notification leads: its own action URL, else the related paper's review page. */
export function getNotificationHref(
	notification: Pick<Notification, 'actionUrl' | 'relatedPaperId'>
): string | null {
	if (notification.actionUrl) return notification.actionUrl;
	if (notification.relatedPaperId) return `/review/paperspool/${notification.relatedPaperId}`;
	return null;
}

export function sortNewestFirst(notifications: Notification[]): Notification[] {
	return [...notifications].sort(
		(a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
	);
}
