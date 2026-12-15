import type { RequestHandler } from '@sveltejs/kit';

import { fsFiles } from '$lib/db/fs';

export const GET: RequestHandler = async () => {
	try {
		const pdfs = await fsFiles
			.find(
				{},
				{
					projection: {
						filename: 1,
						'metadata.id': 1,
						contentType: 1,
						uploadDate: 1
					}
				}
			)
			.toArray();

		return new Response(JSON.stringify(pdfs), {
			headers: {
				'Content-Type': 'application/json'
			}
		});
	} catch (error) {
		console.error('Error retrieving PDFs:', error);
		return new Response('Failed to retrieve PDFs', { status: 500 });
	}
};
