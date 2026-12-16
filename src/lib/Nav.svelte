<script lang="ts">
	import { Avatar, Popover } from '@skeletonlabs/skeleton-svelte';
	import { formatAffiliation } from '$lib/helpers/userAffiliation';
	import { post } from './utils';
	import { invalidateAll } from '$app/navigation';
	import type { User } from './types/User';
	import type { Notification } from './types/Notification';
	import { getInitials } from './utils/GetInitials';
	import NotificationBadge from './components/Notifications/NotificationBadge.svelte';
	import Notifications from './components/Notifications/Notifications.svelte';
	import { onMount } from 'svelte';

	interface Props {
		pathname: string;
		user: User;
		notifications?: Notification[];
		unreadCount?: number;
	}

	let { pathname, user, notifications = [], unreadCount = 0 }: Props = $props();

	let openState = $state(false); // popover do avatar
	let showNotifications = $state(false); // popover das notificações
	let currentNotifications = $state(notifications);
	let currentUnreadCount = $state(unreadCount);

	let affiliation = $derived(formatAffiliation(user));

	// Atualizar estado quando props mudam
	$effect(() => {
		currentNotifications = notifications;
		currentUnreadCount =
			unreadCount || notifications.filter((notification) => !notification.isRead).length;
	});

	// Função para atualizar contador de não lidas
	async function updateUnreadCount() {
		try {
			const response = await fetch('/api/notifications/unread-count');
			if (response.ok) {
				const data = await response.json();
				currentUnreadCount = data.count || 0;
			}
		} catch (error) {
			console.error('Error updating unread count:', error);
		}
	}

	let loadingNotifications = $state(false);

	async function reloadNotifications() {
		loadingNotifications = true;
		try {
			const response = await fetch('/api/notifications');
			if (response.ok) {
				const data = await response.json();
				currentNotifications = data.notifications || [];
			}
		} catch (error) {
			console.error('Error reloading notifications:', error);
		} finally {
			loadingNotifications = false;
		}
		// The loaded list is capped, so the badge always uses the server-side total.
		await updateUnreadCount();
	}
	// Atualizar contador periodicamente
	onMount(() => {
		reloadNotifications();
		const interval = setInterval(reloadNotifications, 30000); // A cada 30 segundos
		return () => clearInterval(interval);
	});

	// Callback quando notificação é lida/deletada
	function handleNotificationChange() {
		reloadNotifications();
		// Opcionalmente recarregar todas as notificações
	}

	async function logout() {
		await post(`/logout`);
		invalidateAll();
	}
</script>

{#if user}
	<div class="flex items-center gap-4">
		<!-- Botão de Notificações -->
		<Popover
			open={showNotifications}
			onOpenChange={(e) => {
				showNotifications = e.open;
				if (e.open) {
					reloadNotifications();
				} else {
					updateUnreadCount();
				}
			}}
			positioning={{ placement: 'bottom-end' }}
			zIndex="50"
			triggerBase="relative"
			contentBase="w-[min(94vw,26rem)] overflow-hidden rounded-2xl border border-surface-200 bg-white shadow-xl dark:border-surface-700 dark:bg-surface-900"
		>
			{#snippet trigger()}
				<NotificationBadge unreadCount={currentUnreadCount} />
			{/snippet}

			{#snippet content()}
				<Notifications
					notifications={currentNotifications}
					unreadCount={currentUnreadCount}
					loading={loadingNotifications}
					onChange={handleNotificationChange}
				/>
			{/snippet}
		</Popover>

		<!-- Popover do Avatar do Usuário -->
		<Popover
			open={openState}
			onOpenChange={(e) => (openState = e.open)}
			positioning={{ placement: 'top-end' }}
			zIndex="50"
			triggerBase=""
			contentBase="card bg-surface-950-50 space-y-4 card p-4 w-72 shadow-xl text-surface-50-950"
			arrow
			arrowBackground="!bg-surface-950 dark:!bg-surface-50"
		>
			{#snippet trigger()}
				{#if user.profilePictureUrl}
					<Avatar src={user.profilePictureUrl} name={user.firstName} size="w-9" />
				{:else}
					<div
						class="w-9 h-9 flex items-center justify-center bg-primary-500 text-white rounded-full"
					>
						<span class="text-xl font-bold">{getInitials(user.firstName, user.lastName)}</span>
					</div>
				{/if}
			{/snippet}

			{#snippet content()}
				<div class="space-y-4 flex flex-col">
					<div class="flex gap-2">
						{#if user.profilePictureUrl}
							<img
								src={user.profilePictureUrl}
								alt={user.firstName}
								class="w-16 h-16 rounded-full object-cover"
							/>
						{:else}
							<div
								class="w-16 h-16 flex items-center justify-center bg-primary-500 text-white rounded-full"
							>
								<span class="text-xl font-bold">{getInitials(user.firstName, user.lastName)}</span>
							</div>
						{/if}
						<div>
							<p class="font-bold">{`${user.firstName} ${user.lastName}`}</p>
							<p class="opacity-50">{user.username}</p>
						</div>
					</div>
					{#if affiliation}
						<p>{affiliation}</p>
					{/if}
					<div class="flex gap-4">
						<small
							><strong>{user?.following.length || 0}</strong>
							<span class="opacity-50">Following</span></small
						>
						<small
							><strong>{user?.followers.length || 0}</strong>
							<span class="opacity-50">Followers</span></small
						>
					</div>

					<a
						data-sveltekit-reload
						class="btn bg-primary-500 w-full text-white"
						href={`/profile/${user.username}`}
						target=""
						rel="noreferrer"
					>
						Profile
					</a>
					<a data-sveltekit-reload class="btn preset-tonal w-full" href="/settings"> Settings </a>
					<button class="btn preset-filled justify-start" onclick={logout}>Sign out</button>
				</div>
			{/snippet}
		</Popover>
	</div>
{:else}
	<a href="/login" class="nav-link whitespace-nowrap" class:active={pathname === '/login'}
		>Sign in</a
	>
	<!-- A filled button so it reads apart from "Sign in" on narrow screens -->
	<a
		href="/register"
		class="btn btn-sm preset-filled-primary-500 rounded-full px-3 whitespace-nowrap"
		aria-current={pathname === '/register' ? 'page' : undefined}>Sign up</a
	>
{/if}
