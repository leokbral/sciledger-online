import { parseActivityScope } from '$lib/server/admin/activityScope';
import { listActivity } from '$lib/server/admin/queries';
import { readPagination } from '$lib/server/admin/pagination';
import { recordAdminAuditEvent } from '$lib/server/authorization/adminAudit';
import { requireSuperAdmin } from '$lib/server/authorization/superAdmin';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
	await requireSuperAdmin(locals.user);

	const pagination = readPagination(url.searchParams);
	// Opens on every event; `scope=sign-ins` or `scope=admin` narrow it.
	const scope = parseActivityScope(url.searchParams.get('scope'));

	const activity = await listActivity(pagination, { scope });

	await recordAdminAuditEvent({
		actor: locals.user,
		action: 'admin.activity.view',
		resourceType: 'activity',
		resourceId: 'list',
		metadata: {
			search: pagination.search || null,
			scope,
			page: pagination.page,
			returned: activity.items.length
		}
	});

	return { activity, scope };
};
