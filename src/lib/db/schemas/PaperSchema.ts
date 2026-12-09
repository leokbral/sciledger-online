import { Schema } from 'mongoose';
import * as crypto from 'crypto';
import { MAX_CORRESPONDING_AUTHORS } from '$lib/utils/paperAuthorAffiliations';

export const PaperSchema: Schema = new Schema({
    _id: { type: String, required: true },
    id: { type: String, default: () => crypto.randomUUID(), unique: true }, // Generating a UUID as default for id
    mainAuthor: { type: String, required: true, ref: 'User' }, // Main author as UUID
    correspondingAuthor: { type: String, required: false, ref: 'User' }, // Corresponding author as UUID
    coAuthors: [{ type: String, ref: 'User' }], // List of co-authors as UUIDs
    authorAffiliations: {
        type: [{
            _id: false,
            userId: { type: String, ref: 'User' },
            username: { type: String },
            name: { type: String, required: true },
            email: { type: String, default: '' },
            orcid: { type: String, default: '' },
            isCorresponding: { type: Boolean, default: false },
            department: { type: String, default: '' },
            affiliation: { type: String, default: '' },
            affiliations: [{
                _id: false,
                id: { type: String },
                organization: { type: String, default: '' },
                department: { type: String, default: '' },
                roleTitle: { type: String, default: '' },
                city: { type: String, default: '' },
                region: { type: String, default: '' },
                country: { type: String, default: '' },
                rorId: { type: String, default: '' },
                displayName: { type: String, default: '' }
            }]
        }],
        validate: {
            validator(value: Array<{ isCorresponding?: boolean }> = []) {
                return (
                    value.filter((author) => author?.isCorresponding === true).length <=
                    MAX_CORRESPONDING_AUTHORS
                );
            },
            message: `A paper can have at most ${MAX_CORRESPONDING_AUTHORS} corresponding authors.`
        }
    },
    creditAuthorStatements: [{
        _id: false,
        userId: { type: String, ref: 'User' },
        authorName: { type: String },
        roles: [{
            type: String,
            enum: [
                'Conceptualization',
                'Data curation',
                'Formal analysis',
                'Funding acquisition',
                'Investigation',
                'Methodology',
                'Project administration',
                'Resources',
                'Software',
                'Supervision',
                'Validation',
                'Visualization',
                'Writing - original draft',
                'Writing - review and editing'
            ]
        }],
        statement: { type: String, default: '' },
        updatedAt: { type: Date, default: () => new Date() }
    }],
    reviewers: [{ type: String, ref: 'User' }], // List of reviewers as UUIDs
    title: { type: String, required: true },
    abstract: { type: String, required: true },
    keywords: [{ type: String, required: true }],
    content: { type: String },
    pdfUrl: { type: String, required: true },
    doi: { type: String, unique: true, sparse: true },
    paperPictures: [{ type: String }], // Renamed from articlePictures to paperPictures
    citations: [{ type: String }], // List of citations as UUIDs
    likes: [{ type: String }], // List of users who liked as UUIDs
    comments: [{ type: String }], // List of comments as UUIDs
    tags: [{ type: String }],
    status: {
        type: String,
        required: true,
        enum: [
            'draft',
            'reviewer assignment',
            'in review',
            'needing corrections',
            'under correction',
            'under final review',
            'awaiting final decision',
            'accepted',
            'published',
            'rejected'
        ],
        default: 'draft'
    },
    price: { type: Number, required: true }, // Publication price field
    score: { type: Number, default: 0, min: 0, max: 5 }, // Publication score field, default 0, range 0 to 5
    authors: [{ type: String, ref: 'User' }],
    /**
     * Co-authors named during submission who have no SciLedger account yet.
     *
     * `authors`, `coAuthors` and `mainAuthor` are all `ref: 'User'`, so an
     * author without an account cannot live in them. That is precisely why the
     * submission form used to create an account (and mail the person) the
     * instant an ORCID result was added -- before the paper was saved, with no
     * way to undo either. These entries hold such an author on the paper
     * itself, so nothing is created and nobody is contacted until the draft is
     * persisted.
     *
     * `inviteSentAt` is the idempotency key: the dispatcher only mails entries
     * where it is unset, so saving the same draft repeatedly, a retried
     * request or a page reload cannot produce a second invitation.
     */
    pendingAuthorInvitations: [{
        _id: false,
        id: { type: String, required: true },
        email: { type: String, required: true },
        firstName: { type: String, default: '' },
        lastName: { type: String, default: '' },
        orcid: { type: String, default: '' },
        /** Position in the author list, so a pending author keeps its place. */
        order: { type: Number, default: 0 },
        isCorresponding: { type: Boolean, default: false },
        department: { type: String, default: '' },
        affiliation: { type: String, default: '' },
        affiliations: [{
            _id: false,
            id: { type: String },
            organization: { type: String, default: '' },
            department: { type: String, default: '' },
            roleTitle: { type: String, default: '' },
            city: { type: String, default: '' },
            region: { type: String, default: '' },
            country: { type: String, default: '' },
            rorId: { type: String, default: '' },
            displayName: { type: String, default: '' }
        }],
        createdAt: { type: Date, default: () => new Date() },
        /** Set once the invitation has actually gone out. Never reset. */
        inviteSentAt: { type: Date, default: null },
        /** Last send failure, kept for diagnosis; does not block a retry. */
        lastInviteError: { type: String, default: '' }
    }],
    peer_review: {
        type: {
            reviewType: { type: String, enum: ['open', 'selected'], required: true },
            assignedReviewers: [{ type: String, ref: 'User' }],
            responses: [{
                _id: false, // Disable automatic Mongoose _id
                reviewerId: { type: String, ref: 'User' },
                status: {
                    type: String,
                    enum: ['pending', 'accepted', 'declined', 'completed'],
                    default: 'pending'
                },
                responseDate: { type: Date },         // When accepted/declined
                assignedAt: { type: Date },           // When officially assigned
                completedAt: { type: Date },          // When the review was completed
                reviewId: { type: String, ref: 'Review' },  // ID of the connected review
                payoutStatus: {
                    type: String,
                    enum: ['pending', 'processing', 'pending_connect', 'paid', 'failed'],
                    default: 'pending'
                },
                payoutClaimedAt: { type: Date },      // Lock taken while a payout is being processed
                payoutAmount: { type: Number },
                payoutTransferId: { type: String },
                payoutAt: { type: Date },
                payoutFailureReason: { type: String }
            }],
            // Add references to reviews
            reviews: [{ type: String, ref: 'Review' }], // List of associated reviews
            averageScore: { type: Number, default: 0, min: 0, max: 5 }, // Average score
            reviewCount: { type: Number, default: 0 }, // Number of completed reviews
            reviewStatus: { type: String, enum: ['not_started', 'in_progress', 'completed'], default: 'not_started' }
        }
    },

    // peer_review: [{ type: String, ref: 'Review' }], // This field now references ReviewSchema
    /* peer_review: {
        type: {
            reviewType: { type: String, enum: ['open', 'selected'], required: true }, // Review type: 'open' for any reviewer, 'selected' for specific reviewers
            assignedReviewers: [{ type: String, ref: 'User' }], // List of specific reviewers if 'selected'
            reviewerResponses: [{
                reviewerId: { type: String, ref: 'User' }, // Reviewer UUID
                counterProposal: { type: String }, // Reviewer counter-proposal
                responseStatus: { type: String, enum: ['accepted', 'declined', 'counter-proposal', 'pending'], default: 'pending' }, // Overall reviewer response status
                reviewerComments: [{ type: String }] // Reviewer comments
            }]
        }
    }, */
    createdAt: { type: String, default: () => new Date().toISOString() },
    updatedAt: { type: String, default: () => new Date().toISOString() },
    statusHistory: [{
        _id: false,
        action: { type: String, required: true },
        permissionKey: { type: String },
        previousStatus: { type: String },
        newStatus: { type: String },
        userId: { type: String, ref: 'User' },
        roleKeys: [{ type: String }],
        metadata: { type: Schema.Types.Mixed, default: {} },
        createdAt: { type: Date, default: () => new Date() }
    }],
    submittedBy: { type: String, required: true, ref: 'User' }, // Field for who submitted the paper
    hubId: { type: String, ref: 'Hub', required: false },
    isLinkedToHub: { type: Boolean, default: false },
    
    // Field to store corrections progress (checklist)
    correctionProgress: {
        type: Map,
        of: Boolean,
        default: new Map()
    },
    responseToReviewers: { type: String, default: '' },
    responseToReviewersVersion: { type: Number, default: 0 },
    
    // Review Slot System (max 3 reviewers)
    reviewSlots: [{
        _id: false, // Disable automatic Mongoose _id
        slotNumber: { type: Number, required: true }, // 1, 2, or 3
        reviewerId: { type: String, ref: 'User', default: null }, // Reviewer ID (null if empty)
        status: { 
            type: String, 
            enum: ['available', 'pending', 'occupied', 'declined'], 
            default: 'available' 
        },
        invitedAt: { type: Date }, // When the invitation was sent
        acceptedAt: { type: Date }, // When the reviewer accepted
        declinedAt: { type: Date } // When the reviewer declined
    }],
    maxReviewSlots: { type: Number, default: 3 }, // Maximum number of slots
    availableSlots: { type: Number, default: 3 }, // Available slots
    
    // Track which review round this paper is in (1 = first review, 2 = review after corrections)
    reviewRound: { type: Number, default: 1 },
    
    // Track phase timestamps for each round
    phaseTimestamps: {
        round1Start: { type: Date },
        round1End: { type: Date },
        correctionStart: { type: Date },
        correctionEnd: { type: Date },
        round2Start: { type: Date },
        round2End: { type: Date }
    },
    
    // Scopus subject classification
    scopusArea: { type: String }, // Deprecated - kept for backward compatibility
    scopusSubArea: { type: String }, // Deprecated - kept for backward compatibility
    scopusClassifications: [{
        area: { type: String, required: true },
        subArea: { type: String, required: true }
    }], // Multiple Scopus classifications for interdisciplinary papers
    
    // Hub rejection fields
    rejectedByHub: { type: Boolean, default: false },
    rejectionReason: { type: String },
    rejectedAt: { type: Date },
    rejectedBy: { type: String, ref: 'User' },
    
    // Mirror of the paper's current PaymentAttempt (source of truth: payment_attempts).
    // Keeps its historical "paymentHold" name for data compatibility.
    paymentHold: {
        stripePaymentIntentId: { type: String }, // Stripe Payment Intent ID
        purpose: { type: String },
        paymentMethodId: { type: String },
        customerId: { type: String },
        captureMethod: { type: String, enum: ['automatic', 'manual'] },
        status: { 
            type: String, 
            enum: ['pending', 'authorized', 'captured', 'released', 'failed', 'cancelled', 'expired', 'refunded'],
            default: 'pending' 
        }, // Status do bloqueio
        amount: { type: Number }, // Valor bloqueado em centavos
        currency: { type: String, default: 'brl' }, // Moeda
        authorizedAt: { type: Date }, // Data/hora de autorização
        capturedAt: { type: Date }, // Data/hora de captura do valor
        releasedAt: { type: Date }, // Data/hora de liberação (se não cobrado)
        failureReason: { type: String }, // Motivo da falha se houver
        receiptUrl: { type: String } // URL do recebimento do Stripe
    },
    paymentPolicyAcceptance: {
        policyVersion: { type: String },
        acceptedAt: { type: Date },
        userId: { type: String, ref: 'User' },
        paperId: { type: String },
        hubId: { type: String, ref: 'Hub' }
    },

    // Supplementary Material - Links to public repositories
    supplementaryMaterials: [{
        _id: false, // Disable automatic Mongoose _id
        id: { type: String, required: true }, // Unique ID for this item
        title: { type: String, required: true }, // Title/description of the material
        url: { type: String, required: true }, // Repository URL
        type: { 
            type: String, 
            enum: ['github', 'figshare', 'zenodo', 'osf', 'dataverse', 'other'],
            required: true 
        }, // Repository type
        description: { type: String }, // Detailed description
        createdAt: { type: Date, default: () => new Date() }, // When it was added
        updatedAt: { type: Date, default: () => new Date() } // Last update
    }],

    // Supplementary Files - Direct file uploads (up to 20MB total per paper)
    supplementaryFiles: [{
        _id: false, // Disable automatic Mongoose _id
        id: { type: String, required: true }, // Unique ID for this item
        filename: { type: String, required: true }, // Original filename
        fileId: { type: String, required: true }, // GridFS file ID
        title: { type: String, required: true }, // Title for the file
        description: { type: String }, // File description
        fileSize: { type: Number, required: true }, // File size in bytes
        mimeType: { type: String, required: true }, // MIME type (e.g., 'application/pdf')
        uploadedBy: { type: String, ref: 'User' }, // User who uploaded the file
        createdAt: { type: Date, default: () => new Date() }, // When it was uploaded
        updatedAt: { type: Date, default: () => new Date() } // Last update
    }]

}, { collection: 'papers' });

