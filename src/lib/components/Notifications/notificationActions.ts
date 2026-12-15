/** Client-side calls shared by the notifications popover and the /notifications page. */

export async function markNotificationAsRead(notificationId: string): Promise<boolean> {
	try {
		const response = await fetch(`/api/notifications/${notificationId}/read`, { method: 'POST' });
		return response.ok;
	} catch (error) {
		console.error('Error marking notification as read:', error);
		return false;
	}
}

export async function markAllNotificationsAsRead(): Promise<boolean> {
	try {
		const response = await fetch('/api/notifications/mark-all-read', { method: 'POST' });
		return response.ok;
	} catch (error) {
		console.error('Error marking all notifications as read:', error);
		return false;
	}
}

export async function deleteNotification(notificationId: string): Promise<boolean> {
	try {
		const response = await fetch(`/api/notifications/${notificationId}`, { method: 'DELETE' });
		return response.ok;
	} catch (error) {
		console.error('Error deleting notification:', error);
		return false;
	}
}
