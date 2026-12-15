import { createEmailLayout, type EmailInformationCardInput } from './emailDesignSystem';

export function buildReviewerInvitationEmailHtml(data: {
	hubName: string;
	invitationUrl: string;
	declineUrl: string;
	paperTitle?: string | null;
	paperAbstract?: string | null;
}) {
	return createEmailLayout({
		title: "You've Been Invited to Join as a Reviewer",
		subtitle: 'Reviewer invitation',
		greeting: 'Hello,',
		message: 'You have been invited to join SciLedger as a reviewer for the following hub:',
		hub: { name: data.hubName },
		paper:
			data.paperTitle || data.paperAbstract
				? {
						title: data.paperTitle || 'Untitled',
						abstract: data.paperAbstract || undefined
					}
				: undefined,
		ctaIntro:
			'To accept this invitation and create your reviewer account, please click the button below:',
		actionLabel: 'Accept Invitation & Register',
		actionUrl: data.invitationUrl,
		secondaryActionIntro:
			'If you are unable to review, you can decline and inform the hub manager:',
		secondaryActionLabel: 'Decline Invitation',
		secondaryActionUrl: data.declineUrl,
		fallbackUrl: data.invitationUrl,
		warning: {
			title: 'Important',
			message: 'This invitation link will expire in 7 days.'
		},
		closing: 'We look forward to having you as part of our reviewer community!'
	});
}

export function buildPasswordResetEmailHtml(firstName: string, resetUrl: string) {
	return createEmailLayout({
		title: 'Reset Your Password',
		subtitle: 'Account security',
		greeting: `Hello ${firstName},`,
		message:
			"We received a request to reset your SciLedger account password. If you didn't make this request, you can safely ignore this email.",
		actionLabel: 'Reset Password',
		actionUrl: resetUrl,
		fallbackUrl: resetUrl,
		warning: {
			title: 'Important',
			message: 'This link will expire in 1 hour for security reasons.'
		},
		closing: 'If you continue having problems, please contact our support team.'
	});
}

export function buildEmailVerificationEmailHtml(firstName: string, verificationUrl: string) {
	return createEmailLayout({
		title: 'Verify Your Email',
		subtitle: 'Account verification',
		greeting: `Hello ${firstName},`,
		message: 'Please confirm your email address to finish setting up your SciLedger account.',
		ctaIntro: 'Click the button below to verify your email address:',
		actionLabel: 'Verify Email',
		actionUrl: verificationUrl,
		fallbackUrl: verificationUrl,
		warning: {
			title: 'Important',
			message:
				'This verification link will expire in 24 hours. If you did not request it, you can safely ignore this email.'
		},
		closing: 'Thank you for joining SciLedger.'
	});
}

export function buildEmailChangeConfirmationEmailHtml(firstName: string, confirmationUrl: string) {
	return createEmailLayout({
		title: 'Confirm Your New Email',
		subtitle: 'Account security',
		greeting: `Hello ${firstName},`,
		message:
			'We received a request to change the email address on your SciLedger account to this address. Confirming will make this your new sign-in email.',
		ctaIntro: 'Click the button below to confirm your new email address:',
		actionLabel: 'Confirm New Email',
		actionUrl: confirmationUrl,
		fallbackUrl: confirmationUrl,
		warning: {
			title: 'Important',
			message:
				'This link will expire in 24 hours. If you did not request this change, you can safely ignore this email.'
		},
		closing: 'If you continue having problems, please contact our support team.'
	});
}

/**
 * Sent when someone signs in with ORCID, whether or not its record exposes a public e-mail.
 * No account exists yet at this point -- confirming this link is what creates
 * it, or links the ORCID iD to the account that already holds this address.
 */
export function buildOrcidSignupConfirmationEmailHtml(firstName: string, confirmationUrl: string) {
	return createEmailLayout({
		title: 'Confirm Your Email',
		subtitle: 'Finish signing in with ORCID',
		greeting: `Hello ${firstName},`,
		message:
			'You signed in to SciLedger with ORCID. Please confirm this contact email before we finish. If this address already belongs to a SciLedger account, confirming will connect your ORCID iD to it, and you will be able to sign in either way.',
		ctaIntro: 'Click the button below to confirm this email address:',
		actionLabel: 'Confirm Email',
		actionUrl: confirmationUrl,
		fallbackUrl: confirmationUrl,
		warning: {
			title: 'Important',
			message:
				'This link will expire in 24 hours. If you did not try to sign in with ORCID, you can safely ignore this email -- no account is created until the link is used.'
		},
		closing: 'If you continue having problems, please contact our support team.'
	});
}

/**
 * Sent instead of the plain change confirmation when an ORCID-only account asks
 * to use an address that already belongs to another SciLedger account. Only the
 * owner of that mailbox reads it, so it can say plainly what confirming does:
 * whoever controls the ORCID iD will be able to sign in to this account.
 */
export function buildOrcidLinkConfirmationEmailHtml(data: {
	requesterName: string;
	orcid: string;
	confirmationUrl: string;
}) {
	return createEmailLayout({
		title: 'Connect an ORCID iD to Your Account',
		subtitle: 'Account security',
		greeting: 'Hello,',
		message:
			'Someone signed in to SciLedger with the ORCID iD below and asked to use this email address. This address already belongs to a SciLedger account. If you confirm, that ORCID iD will be connected to your account and whoever controls it will be able to sign in to your account with ORCID. Your papers, reviews and settings stay as they are; nothing is merged or moved.',
		information: {
			fields: [
				{ label: 'Name on the ORCID sign-in', value: data.requesterName },
				{ label: 'ORCID iD', value: data.orcid }
			]
		},
		ctaIntro: 'Only confirm if this ORCID iD is yours:',
		actionLabel: 'Connect ORCID iD',
		actionUrl: data.confirmationUrl,
		fallbackUrl: data.confirmationUrl,
		warning: {
			title: 'Not you?',
			message:
				'Ignore this email and nothing changes. The link expires in 24 hours. If you keep receiving these requests, contact our support team.'
		},
		closing: 'This message was sent to the address on your SciLedger account for your security.'
	});
}

export function buildEmailChangedNotificationEmailHtml(firstName: string, newEmail: string) {
	return createEmailLayout({
		title: 'Your Account Email Has Changed',
		subtitle: 'Account security',
		greeting: `Hello ${firstName},`,
		message: 'Your SciLedger account email has been changed.',
		information: {
			fields: [{ label: 'New email', value: newEmail }]
		},
		warning: {
			title: 'Was this not you?',
			message: 'If this was not you, contact support immediately.'
		},
		closing: 'This message was sent to your previous email address for your security.'
	});
}

export function buildCoAuthorWelcomeEmailHtml(data: {
	coAuthorName: string;
	inviterName: string;
	projectTitle?: string;
	loginUrl: string;
}) {
	const information: EmailInformationCardInput[] = [];

	if (data.projectTitle) {
		information.push({
			fields: [{ label: 'Project', value: data.projectTitle }]
		});
	}

	information.push({
		title: 'As a co-author, you can:',
		items: [
			'Collaborate on research projects',
			'Manage and edit scientific documents',
			'Track publication progress',
			'Communicate with your research team'
		]
	});

	return createEmailLayout({
		title: 'Welcome to SciLedger!',
		subtitle: 'Co-author access',
		greeting: `Hello ${data.coAuthorName},`,
		message: [
			`Great news! You have been added as a co-author on SciLedger platform by ${data.inviterName}.`,
			'SciLedger is a collaborative platform designed for scientific research and publication management.'
		],
		information,
		ctaIntro: 'To get started, please log in to your account using the button below:',
		actionLabel: 'Access SciLedger',
		actionUrl: data.loginUrl,
		fallbackUrl: data.loginUrl,
		closing:
			"If you're new to the platform, you can use your email address to log in and set up your profile. If you have any questions or need assistance, please don't hesitate to contact our support team."
	});
}
