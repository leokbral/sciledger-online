import type { RequestHandler } from './$types';
import { json } from '@sveltejs/kit';
import { start_mongo } from '$lib/db/mongooseConnection';
import Users from '$lib/db/models/User';
import { respondWithSession } from '$lib/server/auth/authResponse';
import { normalizeEmail } from '$lib/server/auth/normalizeEmail';
import { clearAuthReturnTo } from '$lib/server/auth/returnTo';
import { isSecureRequest } from '$lib/server/auth/sessionCookie';
import { hashPassword, verifyPassword } from '$lib/server/auth/password';

export const POST: RequestHandler = async ({ request, url }) => {
	try {
		await start_mongo(); // Não necessário mais
		const { login, password, rememberMe } = await request.json();

		// Verifica se os dados foram enviados
		if (!login || !password) {
			return json(
				{ errors: 'Email/Username and password are required.', status: 400 },
				{ status: 400 }
			);
		}

		// Adiciona o '@' se não estiver presente no login (no caso de ser um username)
		const trimmedLogin = String(login).trim();
		const usernameCandidate = trimmedLogin.includes('@') ? trimmedLogin : `@${trimmedLogin}`;
		const emailCandidate = normalizeEmail(trimmedLogin);

		// Encontra o usuário no banco de dados
		const user = await Users.findOne({
			$or: [{ email: emailCandidate }, { username: usernameCandidate }]
		}).select('+password');

		if (!user) {
			return json({ errors: 'Invalid credentials.', status: 401 }, { status: 401 });
		}

		const verification = await verifyPassword(String(password), user.password);
		if (!verification.valid) {
			return json({ errors: 'Invalid credentials.', status: 401 }, { status: 401 });
		}

		// Replace legacy PBKDF2 hashes (or weaker bcrypt costs) now that we know the password.
		if (verification.needsRehash) {
			try {
				const upgradedHash = await hashPassword(String(password));
				const filter = user._id ? { _id: user._id } : { id: user.id };
				await Users.updateOne(filter, { $set: { password: upgradedHash } });
			} catch (upgradeError) {
				// The user is authenticated either way; the upgrade is retried on the next login.
				console.error('Password hash upgrade failed:', upgradeError);
			}
		}

		// Usuário autenticado com sucesso
		if (user.emailVerified === false && user.verificationSource === 'register') {
			return json(
				{
					emailVerificationRequired: true,
					email: user.email,
					redirectTo: `/verify-email/pending?email=${encodeURIComponent(user.email)}`
				},
				{ status: 403 }
			);
		}

		const response = await respondWithSession(
			{ user },
			{ request, url, rememberMe: Boolean(rememberMe), method: 'password' }
		);
		clearAuthReturnTo(response, isSecureRequest(url, request));
		return response;
	} catch (err) {
		console.error('Login error:', err);
		return json({ errors: 'Internal server error.', status: 500 }, { status: 500 });
	}
};
