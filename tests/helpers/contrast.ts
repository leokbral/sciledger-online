/**
 * In-page WCAG contrast audit used by Playwright tests.
 *
 * `auditContrast` is passed to `page.evaluate`, so it must stay self-contained:
 * no imports and no references to anything outside its own body.
 */

export interface ContrastIssue {
	text: string;
	ratio: number;
	color: string;
	background: string;
	element: string;
}

export interface ContrastAudit {
	checked: number;
	unverifiable: number;
	issues: ContrastIssue[];
}

export interface ContrastAuditOptions {
	minRatio: number;
}

export function auditContrast({ minRatio }: ContrastAuditOptions): ContrastAudit {
	type Rgba = [number, number, number, number];

	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = 1;
	const ctx = canvas.getContext('2d', { willReadFrequently: true });
	if (!ctx) throw new Error('Canvas 2D context unavailable');

	// Resolve any CSS color (including oklch/color-mix) to sRGB through the canvas.
	const toRgba = (value: string): Rgba => {
		if (!value || value === 'transparent') return [0, 0, 0, 0];
		ctx.clearRect(0, 0, 1, 1);
		ctx.fillStyle = '#000';
		ctx.fillStyle = value;
		ctx.fillRect(0, 0, 1, 1);
		const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
		return [r, g, b, a / 255];
	};

	// Alpha-composite `top` over an opaque `bottom`.
	const over = (top: Rgba, bottom: Rgba): Rgba => {
		const a = top[3];
		return [
			top[0] * a + bottom[0] * (1 - a),
			top[1] * a + bottom[1] * (1 - a),
			top[2] * a + bottom[2] * (1 - a),
			1
		];
	};

	const luminance = ([r, g, b]: Rgba): number => {
		const channel = (v: number) => {
			const s = v / 255;
			return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
		};
		return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
	};

	const ratio = (a: Rgba, b: Rgba): number => {
		const la = luminance(a);
		const lb = luminance(b);
		return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
	};

	const rootBackground = (): Rgba => {
		const body = toRgba(getComputedStyle(document.body).backgroundColor);
		if (body[3] > 0) return over(body, [255, 255, 255, 1]);
		const html = toRgba(getComputedStyle(document.documentElement).backgroundColor);
		return html[3] > 0 ? over(html, [255, 255, 255, 1]) : [255, 255, 255, 1];
	};

	// Effective background: composite translucent layers up to the first opaque one.
	// Returns null when an image or gradient makes the background unknowable.
	const effectiveBackground = (element: Element): Rgba | null => {
		const layers: Rgba[] = [];
		for (let node: Element | null = element; node; node = node.parentElement) {
			const style = getComputedStyle(node);
			if (style.backgroundImage && style.backgroundImage !== 'none') return null;
			const color = toRgba(style.backgroundColor);
			if (color[3] > 0) {
				layers.push(color);
				if (color[3] >= 1) break;
			}
		}
		let result: Rgba =
			layers.length && layers[layers.length - 1][3] >= 1
				? (layers.pop() as Rgba)
				: rootBackground();
		while (layers.length) result = over(layers.pop() as Rgba, result);
		return result;
	};

	const isExempt = (element: Element): boolean =>
		Boolean(element.closest('[disabled], [aria-disabled="true"], [aria-hidden="true"]'));

	const describe = (element: Element): string => {
		const classes = String(element.getAttribute('class') ?? '')
			.trim()
			.split(/\s+/)
			.filter(Boolean)
			.slice(0, 6)
			.join('.');
		return element.tagName.toLowerCase() + (classes ? `.${classes}` : '');
	};

	const fmt = (c: Rgba) => `rgb(${c.slice(0, 3).map(Math.round).join(', ')})`;

	const issues: ContrastIssue[] = [];
	const seen = new Set<string>();
	let checked = 0;
	let unverifiable = 0;

	const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
	while (walker.nextNode()) {
		const text = (walker.currentNode.textContent ?? '').trim();
		// Only text with letters or digits; emoji and symbols are not color-dependent.
		if (!/[\p{L}\p{N}]/u.test(text)) continue;
		const element = walker.currentNode.parentElement;
		if (!element || isExempt(element)) continue;

		const style = getComputedStyle(element);
		if (style.visibility === 'hidden' || style.display === 'none') continue;
		if (Number(style.opacity) === 0) continue;
		const rect = element.getBoundingClientRect();
		if (rect.width === 0 || rect.height === 0) continue;

		const background = effectiveBackground(element);
		if (!background) {
			unverifiable++;
			continue;
		}
		const foreground = over(toRgba(style.color), background);
		const value = ratio(foreground, background);
		checked++;

		if (value < minRatio) {
			const key = `${describe(element)}|${text.slice(0, 40)}`;
			if (seen.has(key)) continue;
			seen.add(key);
			issues.push({
				text: text.slice(0, 80),
				ratio: Math.round(value * 100) / 100,
				color: fmt(foreground),
				background: fmt(background),
				element: describe(element)
			});
		}
	}

	return { checked, unverifiable, issues };
}
