<script lang="ts">
	import { goto } from '$app/navigation';
	import PaperPublishPage from '$lib/Pages/Paper/PaperPublishPage.svelte';
	import { post } from '$lib/utils/index.js';
	//import { userProfiles } from '../../UserProfile';
	//import Publisher from './Publisher.svelte';

	interface Props {
		data: any;
	}

	let { data }: Props = $props();
	let userProfiles = data.users;
	//let articleComponent: PaperPublishPage;

	let hubId = $derived(data.submissionHub?.id);

	async function savePaper(store: any) {
		const paper = {
			...store,
			...(hubId && { hubId, isLinkedToHub: true })
		};
		try {
			const response = await post(`/publish/new`, paper);

			if (response?.code === 'payment_required') {
				alert('Please save this standalone paper as a draft before starting payment.');
				return;
			}
			if (response?.code === 'supplementary_total_limit_exceeded') {
				alert(response.error || 'Os arquivos suplementares excedem o limite total de 20 MB.');
				return;
			}

			if (response.paper) {
				const isSubmitted = store?.status === 'reviewer assignment';
				goto(`/publish/edit/${response.paper.id}${isSubmitted ? '?submitted=1' : ''}`);
			} else {
				alert(`Issue! ${JSON.stringify(response)}`);
			}
		} catch (error) {
			console.error('Failed to save paper:', error);
			alert('An error occurred. Please try again.');
		}
	}
</script>

<!-- <Publisher
	article={{
		title: '',
		description: '',
		body: '',
		tagList: []
	}}
	errors={form?.errors}
/> -->

<!-- <Publisher
	article={{
		title: '',
		description: '',
		body: '',
		tagList: []
	}}
	errors={''}
/> -->

<!-- <PaperPublishPage
	article={{
		title: '',
		authors: [],
		mainAuthorId: '',
		abstract: '', //{ time: Date.now(), blocks: [] },
		coAuthorsIds: [], //{ time: Date.now(), blocks: [] },
		id: 'string', // ID único gerado para o paper
		correspondingAuthor: 'string', // Autor correspondente como UUID
		reviewers: [], // Lista de revisores como UUIDs
		keywords: [],
		content: '',
		pdfUrl: '',
		paperPictures: [], // Alterado de PaperPictures para paperPictures
		citations: [], // Lista de citações como UUIDs
		likes: [], // Lista de usuários que curtiram como UUIDs
		comments: [], // Lista de comentários como UUIDs
		tags: [],
		status: 'string',
		price: 0,
		score: 0,
		submittedBy: '' 
	}}
	bind:this={articleComponent}
	authorsOptions={userProfiles}
/> -->

<div class="mb-4 rounded-lg border-l-4 border-blue-500 bg-blue-50 p-4 dark:bg-blue-950/40">
	<p class="text-sm text-blue-900 dark:text-blue-100">
		Need help with submission?
		<a class="font-semibold underline hover:opacity-80" href="/help/how-to-submit"
			>Read the guide: How to Submit</a
		>
	</p>
</div>

<PaperPublishPage
	author={data.user}
	authorsOptions={userProfiles}
	{savePaper}
	submissionHub={data.submissionHub}
/>
<!-- <PaperPublishPage on:savePaper={hdlSavePaper} author={data.user} authorsOptions={userProfiles} /> -->
