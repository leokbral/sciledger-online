import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ find: vi.fn(), sendMail: vi.fn() }));
vi.mock('nodemailer', () => ({
	default: { createTransport: () => ({ sendMail: mocks.sendMail }) }
}));
vi.mock('$env/dynamic/private', () => ({
	env: {
		SMTP_USER: 'noreply@sciledger.online',
		SMTP_PASS: 'password',
		SITE_URL: 'https://sciledger.online'
	}
}));
vi.mock('$lib/db/models/User', () => ({ default: { find: mocks.find } }));

describe('paper lifecycle email recipients', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.sendMail.mockResolvedValue(undefined);
	});

	it('sends only to confirmed user contacts', async () => {
		mocks.find.mockReturnValue({
			select: () => ({
				lean: async () => [
					{ id: 'verified', email: 'ada@example.com', emailVerified: true },
					{ id: 'unverified', email: 'other@example.com', emailVerified: false },
					{ id: 'placeholder', email: '0000-0001-0002-0003@orcid.placeholder', emailVerified: true }
				]
			})
		});
		const { PaperLifecycleEmailService } = await import('./PaperLifecycleEmailService');
		await PaperLifecycleEmailService.sendSubmissionConfirmation({
			paperId: 'paper-1',
			paperTitle: 'Research',
			authorIds: ['verified', 'unverified', 'placeholder']
		});
		expect(mocks.sendMail).toHaveBeenCalledTimes(1);
		expect(mocks.sendMail).toHaveBeenCalledWith(expect.objectContaining({ to: 'ada@example.com' }));
	});
});
