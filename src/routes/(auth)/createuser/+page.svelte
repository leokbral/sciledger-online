<script lang="ts">
	import { preventDefault } from 'svelte/legacy';

	let name = $state('');
	let email = $state('');
	let password = $state('');
	let confirmPassword = $state('');
	let handle = $state('');

	// Adiciona '@' ao handle apenas no envio dos dados
	function formatHandle(handle: string): string {
		return handle.startsWith('@') ? handle : `@${handle}`;
	}

	async function handleSubmit() {
		if (password !== confirmPassword) {
			alert('Passwords do not match.');
			return;
		}

		const formattedHandle = formatHandle(handle);

		const response = await fetch('/api/createuser', {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json'
			},
			body: JSON.stringify({
				name,
				email,
				password,
				handle: formattedHandle
			})
		});

		if (response.ok) {
			alert('User created successfully.');
		} else {
			const errorData = await response.json();
			alert(`Failed to create user: ${errorData.error}`);
		}
	}
</script>

<form onsubmit={preventDefault(handleSubmit)}>
	<label for="name">Name:</label>
	<input id="name" type="text" bind:value={name} required />

	<label for="email">Email:</label>
	<input id="email" type="email" bind:value={email} required />

	<label for="handle">Username:</label>
	<input id="handle" type="text" bind:value={handle} placeholder="username" required />

	<label for="password">Password:</label>
	<input id="password" type="password" bind:value={password} required />

	<label for="confirmPassword">Confirm password:</label>
	<input id="confirmPassword" type="password" bind:value={confirmPassword} required />

	<button type="submit">Create user</button>
</form>
