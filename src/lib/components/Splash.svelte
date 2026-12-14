<script lang="ts">
	interface Props {
		/** Short status line shown under the brand name. */
		message?: string;
	}

	let { message = 'Loading' }: Props = $props();

	// Master symbol path (brand/logo/sciledger-symbol.svg). Kept inline so the
	// fill can switch to the Reverse blue variant in dark mode without new assets.
	const SYMBOL_PATH =
		'M76 4H28C14.7452 4 4 14.7452 4 28C4 41.2548 14.7452 52 28 52H44V34H28C24.6863 34 22 31.3137 22 28C22 24.6863 24.6863 22 28 22H76Z';
</script>

<div
	class="splash fixed inset-0 z-50 flex items-center justify-center bg-surface-50 dark:bg-surface-950"
	role="status"
	aria-live="polite"
	aria-label={`SciLedger — ${message}`}
>
	<div class="backdrop-glow" aria-hidden="true"></div>
	<div class="backdrop-ruled" aria-hidden="true"></div>

	<div class="content relative flex flex-col items-center">
		<svg
			class="symbol"
			viewBox="-8 -8 112 112"
			width="72"
			height="72"
			aria-hidden="true"
			focusable="false"
		>
			<g>
				<path d={SYMBOL_PATH} />
				<path d={SYMBOL_PATH} transform="rotate(180 48 48)" />
			</g>
		</svg>

		<p class="brand-name mt-6 text-surface-900 dark:text-surface-50">SciLedger</p>

		<div class="ledger mt-7" aria-hidden="true">
			<span class="entry" style="--w: 100%; --d: 0s"></span>
			<span class="entry" style="--w: 72%; --d: 0.18s"></span>
			<span class="entry" style="--w: 86%; --d: 0.36s"></span>
		</div>

		<p class="message mt-5 text-surface-500 dark:text-surface-400">{message}</p>
	</div>
</div>

<style>
	/* Brand palette — brand/brand-guidelines.md */
	.splash {
		--brand-primary: #2563eb;
		--brand-reverse: #60a5fa;
		--ledger-ink: var(--brand-primary);
		--ledger-track: rgba(17, 24, 39, 0.08);
		--grid-line: rgba(37, 99, 235, 0.07);
		/* Primary + Secondary washes; background only, never on the symbol. */
		--glow-main: rgba(37, 99, 235, 0.1);
		--glow-soft: rgba(14, 165, 233, 0.06);

		height: 100dvh;
		padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom)
			env(safe-area-inset-left);
		animation: splash-in 220ms ease-out both;
	}

	:global(.dark) .splash {
		--ledger-ink: var(--brand-reverse);
		--ledger-track: rgba(249, 250, 251, 0.1);
		--grid-line: rgba(96, 165, 250, 0.08);
		/* Reverse blue + Accent washes for dark surfaces. */
		--glow-main: rgba(96, 165, 250, 0.14);
		--glow-soft: rgba(99, 102, 241, 0.08);
	}

	.backdrop-glow,
	.backdrop-ruled {
		position: absolute;
		inset: 0;
		pointer-events: none;
	}

	/* Soft brand light behind the mark. */
	.backdrop-glow {
		background:
			radial-gradient(circle at 50% 46%, var(--glow-main), transparent 42%),
			radial-gradient(circle at 64% 62%, var(--glow-soft), transparent 38%);
	}

	/* Faint ledger rules, faded toward the edges so the centre stays clean. */
	.backdrop-ruled {
		--rule-mask: radial-gradient(ellipse 55% 45% at 50% 50%, #000 0%, transparent 100%);

		background-image: linear-gradient(var(--grid-line) 1px, transparent 1px);
		background-size: 100% 28px;
		mask-image: var(--rule-mask);
		-webkit-mask-image: var(--rule-mask);
	}

	.content {
		animation: rise-in 520ms cubic-bezier(0.22, 1, 0.36, 1) both;
	}

	/* The symbol itself is never distorted, split or effected (brand rules). */
	.symbol {
		fill: var(--brand-primary);
	}

	:global(.dark) .symbol {
		fill: var(--brand-reverse);
	}

	.brand-name {
		font-family: Inter, system-ui, 'Segoe UI', Arial, sans-serif;
		font-size: 1.375rem;
		font-weight: 600;
		letter-spacing: -0.011em;
		line-height: 1;
	}

	.message {
		font-size: 0.8125rem;
		font-weight: 500;
		letter-spacing: 0.01em;
	}

	/* Three ledger entries recorded one after another. */
	.ledger {
		display: flex;
		width: 9.5rem;
		flex-direction: column;
		gap: 0.5rem;
	}

	.entry {
		position: relative;
		display: block;
		width: var(--w);
		height: 0.1875rem;
		overflow: hidden;
		border-radius: 999px;
		background: var(--ledger-track);
	}

	.entry::after {
		position: absolute;
		inset: 0;
		border-radius: inherit;
		background: var(--ledger-ink);
		content: '';
		transform: scaleX(0);
		transform-origin: left center;
		animation: record 2.4s cubic-bezier(0.65, 0, 0.35, 1) var(--d) infinite;
	}

	@keyframes record {
		0% {
			transform: scaleX(0);
			transform-origin: left center;
		}
		38% {
			transform: scaleX(1);
			transform-origin: left center;
		}
		62% {
			transform: scaleX(1);
			transform-origin: right center;
		}
		100% {
			transform: scaleX(0);
			transform-origin: right center;
		}
	}

	@keyframes splash-in {
		from {
			opacity: 0;
		}
		to {
			opacity: 1;
		}
	}

	@keyframes rise-in {
		from {
			opacity: 0;
			transform: translateY(8px);
		}
		to {
			opacity: 1;
			transform: translateY(0);
		}
	}

	/* Mobile: portrait-friendly backdrop, optical centring, tighter scale. */
	@media (max-width: 640px) {
		.backdrop-glow {
			background:
				radial-gradient(circle at 50% 44%, var(--glow-main), transparent 62%),
				radial-gradient(circle at 70% 60%, var(--glow-soft), transparent 50%);
		}

		.backdrop-ruled {
			--rule-mask: radial-gradient(ellipse 85% 40% at 50% 46%, #000 0%, transparent 100%);

			background-size: 100% 24px;
		}

		.content {
			margin-top: -6dvh;
		}

		.symbol {
			width: 4rem;
			height: 4rem;
		}

		.brand-name {
			margin-top: 1.25rem;
			font-size: 1.25rem;
		}

		.ledger {
			width: 8rem;
			margin-top: 1.5rem;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.splash,
		.content {
			animation: none;
		}

		.entry::after {
			transform: scaleX(1);
			animation: settle 1.6s ease-in-out var(--d) infinite alternate;
		}

		@keyframes settle {
			from {
				opacity: 0.35;
			}
			to {
				opacity: 1;
			}
		}
	}
</style>
