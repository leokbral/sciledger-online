import type { RequestHandler } from './$types';
import { json } from '@sveltejs/kit';
import * as crypto from 'crypto';
import Users from '$lib/db/models/User';
import { start_mongo } from '$lib/db/mongooseConnection';
import { normalizeEmail } from '$lib/server/auth/normalizeEmail';
import { MAX_PASSWORD_BYTES, fitsBcrypt, hashPassword } from '$lib/server/auth/password';
import { findValidEmailReviewerInvitation } from '$lib/server/auth/emailReviewerInvitation';
import {
	generateEmailVerificationToken,
	getEmailVerificationExpiresAt,
	getEmailVerificationUrl,
	hashEmailVerificationToken,
	sendEmailVerification
} from '$lib/server/auth/emailVerification';

const TERMS_VERSION = 'terms-v1';
const PRIVACY_VERSION = 'privacy-v1';

export const POST: RequestHandler = async ({ request, url }) => {
	await start_mongo(); // Não necessário mais

	try {
		const {
			firstName,
			lastName,
			username,
			country,
			state,
			dob,
			email,
			password,
			confirmPassword,
			termsAccepted,
			privacyAccepted,
			inviteToken
		} = await request.json();

		// Verifica se todas as informações necessárias foram enviadas
		if (
			!firstName ||
			!lastName ||
			!username ||
			!country ||
			!dob ||
			!email ||
			!password ||
			!confirmPassword
		) {
			return json({ error: 'All fields are required.' }, { status: 400 });
		}

		if (termsAccepted !== true || privacyAccepted !== true) {
			return json({ error: 'Terms and Privacy Policy acceptance is required.' }, { status: 400 });
		}

		// bcrypt ignores anything past 72 bytes, so longer passwords are refused outright.
		if (typeof password !== 'string' || !fitsBcrypt(password)) {
			return json(
				{ error: `Password must be at most ${MAX_PASSWORD_BYTES} bytes long.` },
				{ status: 400 }
			);
		}

		if (password !== confirmPassword) {
			return json({ error: 'Passwords do not match.' }, { status: 400 });
		}

		const normalizedEmail = normalizeEmail(email);

		// Verifica se o usuário já existe
		const existingUser = await Users.findOne({ email: normalizedEmail });
		if (existingUser) {
			return json({ error: 'A user with this email already exists.' }, { status: 409 });
		}

		// Validação do handle: deve ser único, sem espaços e começar com "@"
		const usernamePattern = /^@[A-Za-z0-9_]{3,}$/;
		if (!usernamePattern.test(username)) {
			return json({ error: 'Invalid username. It must not contain spaces.' }, { status: 400 });
		}

		// Verifica se o usuário já existe
		const existingUsername = await Users.findOne({ username });
		if (existingUsername) {
			return json({ error: 'This username is already taken.' }, { status: 409 });
		}

		const hashedPassword = await hashPassword(password);

		const id = crypto.randomUUID();

		// A invitation only counts when it is validated server-side against the
		// database (pending, unexpired, and issued for this exact email). The
		// Referer header is attacker-controlled and must never drive this decision.
		const invitation = await findValidEmailReviewerInvitation(inviteToken, normalizedEmail);
		const shouldSendEmailVerification = !invitation;
		const emailVerificationToken = shouldSendEmailVerification
			? generateEmailVerificationToken()
			: '';
		const emailVerificationTokenHash = shouldSendEmailVerification
			? hashEmailVerificationToken(emailVerificationToken)
			: undefined;
		const emailVerificationExpiresAt = shouldSendEmailVerification
			? getEmailVerificationExpiresAt()
			: undefined;
		const emailVerificationLastSentAt = shouldSendEmailVerification ? new Date() : undefined;
		// Cria um novo usuário
		const newUser = new Users({
			_id: id,
			id: id,
			username,
			firstName,
			lastName,
			country,
			state,
			dob,
			email: normalizedEmail,
			handle: normalizedEmail,
			password: hashedPassword,
			emailVerified: false,
			...(shouldSendEmailVerification
				? {
						emailVerificationTokenHash,
						emailVerificationExpiresAt,
						emailVerificationLastSentAt,
						verificationSource: 'register'
					}
				: {}),
			termsVersion: TERMS_VERSION,
			termsAcceptedAt: new Date(),
			privacyVersion: PRIVACY_VERSION,
			privacyAcceptedAt: new Date(),
			isAdmin: false,
			createdAt: new Date(),
			updatedAt: new Date()
		});

		// Salva o usuário no banco de dados
		await newUser.save();
		if (shouldSendEmailVerification) {
			try {
				await sendEmailVerification({
					to: newUser.email,
					firstName: newUser.firstName,
					verificationUrl: getEmailVerificationUrl(url.origin, emailVerificationToken)
				});
			} catch (error) {
				console.error('Failed to send verification email:', error);
				newUser.emailVerificationLastSentAt = undefined;
				await newUser.save();
				return json(
					{
						error:
							'Your account was created, but we could not send the verification email. Please try resending it later.',
						code: 'email_delivery_failed',
						accountCreated: true,
						email: newUser.email,
						redirectTo: `/verify-email/pending?${new URLSearchParams({ email: newUser.email, delivery: 'failed' })}`
					},
					{ status: 503 }
				);
			}
		}

		// Resposta de sucesso
		return json(
			{
				user: { id: newUser.id, email: newUser.email },
				...(shouldSendEmailVerification
					? {
							emailVerificationRequired: true,
							redirectTo: `/verify-email/pending?${new URLSearchParams({ email: newUser.email })}`
						}
					: {})
			},
			{ status: 201 }
		);
	} catch (error) {
		console.error('Error registering user:', error);
		return json({ error: 'Internal server error.' }, { status: 500 });
	}
};
