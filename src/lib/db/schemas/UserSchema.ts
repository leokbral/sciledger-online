import { Schema } from 'mongoose';
import * as crypto from 'crypto';

export const UserSchema: Schema = new Schema({
	_id: { type: String, required: true },
	id: { type: String, default: () => crypto.randomUUID(), unique: true }, // Generating a UUID as default for userId
	firstName: { type: String, required: true, unique: false }, // First name
	lastName: { type: String, required: true, unique: false }, // Last name
	country: { type: String, required: false, unique: false, default: '' }, // Country (optional for ORCID)
	state: { type: String, required: false, unique: false, default: '' }, // State/province (optional)
	dob: { type: String, required: false, unique: false, default: '' }, // Date of Birth (optional for ORCID)
	username: { type: String, required: true, unique: true }, // User handle, unique and required
	email: { type: String, required: true, unique: true }, // User email
	// Secrets use select: false so no query or populate returns them by default;
	// read them with .select('+field'). See $lib/server/users/userProjection.
	password: { type: String, required: false, select: false }, // User password (optional for ORCID login)
	refreshToken: { type: String, select: false }, // Token for managing login sessions
	firstLoginAt: { type: Date }, // Earliest recorded successful login
	lastLoginAt: { type: Date }, // Most recent successful login, retained after session expiry
	resetPasswordTokenHash: { type: String, index: true, select: false },
	resetPasswordExpiresAt: { type: Date }, // Password reset token expiry
	emailVerified: { type: Boolean, default: false }, // Email verification
	emailVerifiedAt: { type: Date },
	emailVerificationTokenHash: { type: String, index: true, select: false },
	emailVerificationExpiresAt: { type: Date },
	emailVerificationLastSentAt: { type: Date },
	verificationSource: { type: String },
	// Secure email change fields
	pendingEmail: { type: String },
	pendingEmailTokenHash: { type: String, index: true, select: false },
	pendingEmailExpiresAt: { type: Date },
	pendingEmailLastSentAt: { type: Date },
	// ORCID OAuth fields
	orcid: { type: String, unique: true, sparse: true }, // User's ORCID iD
	orcidAccessToken: { type: String, select: false }, // ORCID access token
	orcidRefreshToken: { type: String, select: false }, // ORCID refresh token
	orcidTokenExpiry: { type: Date }, // ORCID token expiry date
	// Set on an ORCID-only account whose iD was moved to an existing account that
	// confirmed the address; kept so an admin can reconcile what stayed behind.
	orcidLinkedToUserId: { type: String },
	orcidLinkedAt: { type: Date },
	profileCompletedAt: { type: Date }, // When user completed their profile (especially after ORCID login)
	darkMode: { type: Boolean, default: false }, // Dark mode
	roles: {
		// User roles definition
		author: { type: Boolean, default: true },
		reviewer: { type: Boolean, default: false },
		admin: { type: Boolean, default: false },
		editor: { type: Boolean, default: false }
	},
	bio: { type: String, default: '' }, // User biography with default value
	profilePictureUrl: { type: String, default: '' }, // Profile picture URL with default value
	institution: { type: String, default: '' }, // Institution with default value
	position: { type: String, default: '' }, // User's position with default value
	performanceReviews: {
		// User performance information
		averageReviewDays: { type: Number, default: 0 }, // Average review days with default value
		recommendations: [{ type: String, default: '' }], // Received recommendations
		responseTime: { type: Number, default: 0 }, // Average response time with default value
		expertise: [{ type: String, default: '' }] // Areas of expertise with default value
	},
	reviewerPayments: {
		stripeConnectAccountId: { type: String, default: '' },
		onboardingComplete: { type: Boolean, default: false },
		detailsSubmitted: { type: Boolean, default: false },
		chargesEnabled: { type: Boolean, default: false },
		transfersEnabled: { type: Boolean, default: false },
		payoutsEnabled: { type: Boolean, default: false },
		defaultCurrency: { type: String, default: 'brl' },
		totalEarnedCents: { type: Number, default: 0 },
		totalPaidOutCents: { type: Number, default: 0 },
		pendingPayoutCents: { type: Number, default: 0 },
		onboardingStartedAt: { type: Date },
		onboardingCompletedAt: { type: Date },
		lastPayoutAt: { type: Date }
	},
	billingStatus: {
		type: String,
		enum: ['current', 'past_due', 'delinquent', 'blocked'],
		default: 'current',
		index: true
	},
	billingStatusReason: { type: String },
	billingStatusUpdatedAt: { type: Date },
	termsVersion: { type: String },
	termsAcceptedAt: { type: Date },
	privacyVersion: { type: String },
	privacyAcceptedAt: { type: Date },
	connections: [{ type: String, ref: 'User' }], // IDs of connected users
	followers: [{ type: String, ref: 'User' }], // IDs of followers
	following: [{ type: String, ref: 'User' }], // IDs of followed users
	papers: [{ type: String, ref: 'Paper' }], // IDs of the user's publications
	hubs: [{ type: String, ref: 'Hub', default: [] }], // IDs of the user's hubs
	createdAt: { type: String, default: () => new Date().toISOString() },
	updatedAt: { type: String, default: () => new Date().toISOString() }
});
