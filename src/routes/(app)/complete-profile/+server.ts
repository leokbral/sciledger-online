import type { RequestHandler } from './$types';
import { json } from '@sveltejs/kit';
import { start_mongo } from '$lib/db/mongooseConnection';
import Users from '$lib/db/models/User';

interface CompleteProfileRequest {
	firstName: string;
	lastName: string;
	email?: unknown;
	country?: string;
	dob?: string;
}

export const POST: RequestHandler = async ({ request, locals }) => {
	try {
		await start_mongo();

		const data: CompleteProfileRequest = await request.json();

		// Valida dados obrigatórios
		if (!data.firstName || !data.lastName) {
			return json(
				{
					success: false,
					message: 'First and last name are required'
				},
				{ status: 400 }
			);
		}

		// complete-profile only ever manages profile fields (name, country,
		// birthday, ...). Email changes require proof of ownership and must go
		// through POST /api/account/email-change instead -- reject the field
		// here rather than silently accepting or ignoring it, so a caller still
		// sending it gets a clear signal to switch endpoints.
		if (typeof data.email === 'string' && data.email.trim()) {
			return json(
				{
					success: false,
					message:
						'Email changes are not supported here. Use POST /api/account/email-change instead.'
				},
				{ status: 400 }
			);
		}

		const userId = locals.user?.id ? String(locals.user.id) : null;

		if (!userId) {
			return json(
				{
					success: false,
					message: 'Could not identify the user'
				},
				{ status: 401 }
			);
		}

		const user = await Users.findOne({ $or: [{ id: userId }, { _id: userId }] });

		if (!user) {
			return json(
				{
					success: false,
					message: 'User not found'
				},
				{ status: 404 }
			);
		}

		// Atualiza os dados
		user.firstName = data.firstName;
		user.lastName = data.lastName;
		user.country = data.country || '';
		user.dob = data.dob || '';
		user.profileCompletedAt = new Date(); // Flag para rastrear quando completou

		await user.save();

		return json(
			{
				success: true,
				message: 'Profile updated successfully'
			},
			{ status: 200 }
		);
	} catch (error) {
		console.error('❌ Error completing profile:', error);
		return json(
			{
				success: false,
				message: 'Failed to update profile. Please try again.'
			},
			{ status: 500 }
		);
	}
};
