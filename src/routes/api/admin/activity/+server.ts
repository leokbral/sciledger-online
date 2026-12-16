import { respondWithAdminList } from '$lib/server/admin/apiResponse';
import { parseActivityScope } from '$lib/server/admin/activityScope';
import { listActivity } from '$lib/server/admin/queries';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async (event) =>
	respondWithAdminList(event, {
		action: 'admin.activity.view',
		resourceType: 'activity',
		load: (pagination, url) =>
			listActivity(pagination, { scope: parseActivityScope(url.searchParams.get('scope')) }),
		auditMetadata: (url) => ({ scope: parseActivityScope(url.searchParams.get('scope')) })
	});
