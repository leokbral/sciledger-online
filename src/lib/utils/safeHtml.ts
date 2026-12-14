import sanitizeHtml from 'sanitize-html';

/**
 * Sanitization policies for user-provided HTML rendered with {@html}.
 *
 * Paper titles, abstracts and bodies, hub texts and notification bodies are
 * written by users (or converted from their DOCX files) and are shown to other
 * users. Everything rendered as HTML goes through one of these policies, via
 * the SafeHtml component, so scripts, event handlers and javascript: URLs can
 * never run in another user's browser.
 */

const MATHML_TAGS = [
	'math',
	'semantics',
	'annotation',
	'mrow',
	'mi',
	'mn',
	'mo',
	'ms',
	'mtext',
	'mspace',
	'mfrac',
	'msqrt',
	'mroot',
	'mstyle',
	'merror',
	'mpadded',
	'mphantom',
	'mfenced',
	'menclose',
	'msub',
	'msup',
	'msubsup',
	'munder',
	'mover',
	'munderover',
	'mmultiscripts',
	'mprescripts',
	'none',
	'mtable',
	'mtr',
	'mtd',
	'mlabeledtr'
];

const MATHML_ATTRIBUTES = [
	'xmlns',
	'display',
	'displaystyle',
	'mathvariant',
	'mathsize',
	'mathcolor',
	'mathbackground',
	'scriptlevel',
	'fence',
	'separator',
	'separators',
	'stretchy',
	'symmetric',
	'largeop',
	'movablelimits',
	'accent',
	'accentunder',
	'form',
	'lspace',
	'rspace',
	'linethickness',
	'open',
	'close',
	'notation',
	'columnalign',
	'rowalign',
	'columnspacing',
	'rowspacing',
	'columnlines',
	'rowlines',
	'frame',
	'width',
	'height',
	'depth',
	'encoding'
];

/** CSS values may never load resources or run legacy expressions. */
const SAFE_CSS_VALUE = /^(?!.*(?:url\s*\(|expression\s*\(|javascript:)).*$/i;

/**
 * Presentation properties only. Positioning (position, top, z-index...) is
 * left out so content cannot overlay the application UI.
 */
const ALLOWED_STYLE_PROPERTIES = [
	'color',
	'background-color',
	'text-align',
	'text-decoration',
	'text-indent',
	'text-transform',
	'font-weight',
	'font-style',
	'font-size',
	'font-family',
	'font-variant',
	'vertical-align',
	'line-height',
	'letter-spacing',
	'white-space',
	'direction',
	'width',
	'max-width',
	'min-width',
	'height',
	'max-height',
	'min-height',
	'margin',
	'margin-top',
	'margin-right',
	'margin-bottom',
	'margin-left',
	'padding',
	'padding-top',
	'padding-right',
	'padding-bottom',
	'padding-left',
	'border',
	'border-top',
	'border-right',
	'border-bottom',
	'border-left',
	'border-color',
	'border-style',
	'border-width',
	'border-collapse',
	'border-spacing',
	'display',
	'float',
	'clear',
	'list-style-type'
];

const allowedStyles = {
	'*': Object.fromEntries(ALLOWED_STYLE_PROPERTIES.map((property) => [property, [SAFE_CSS_VALUE]]))
};

const GLOBAL_ATTRIBUTES = ['class', 'id', 'title', 'lang', 'dir', 'style', 'data-*'];

const mathAttributes = Object.fromEntries(MATHML_TAGS.map((tag) => [tag, MATHML_ATTRIBUTES]));

const RICH_POLICY: sanitizeHtml.IOptions = {
	allowedTags: [...sanitizeHtml.defaults.allowedTags, 'img', 'del', 'ins', ...MATHML_TAGS],
	allowedAttributes: {
		...mathAttributes,
		'*': GLOBAL_ATTRIBUTES,
		a: ['href', 'name', 'target', 'rel'],
		img: ['src', 'alt', 'title', 'width', 'height', 'loading'],
		ol: ['start', 'type', 'reversed'],
		li: ['value'],
		td: ['colspan', 'rowspan', 'align', 'valign'],
		th: ['colspan', 'rowspan', 'scope', 'align', 'valign'],
		col: ['span', 'width'],
		colgroup: ['span', 'width'],
		time: ['datetime']
	},
	allowedSchemes: ['http', 'https', 'mailto'],
	allowedSchemesByTag: { img: ['http', 'https', 'data'] },
	allowProtocolRelative: false,
	allowedStyles,
	transformTags: {
		// Links that open a new tab must not get access to window.opener.
		a: (tagName, attribs) =>
			attribs.target === '_blank'
				? { tagName, attribs: { ...attribs, rel: 'noopener noreferrer' } }
				: { tagName, attribs }
	}
};

const INLINE_POLICY: sanitizeHtml.IOptions = {
	allowedTags: [
		'b',
		'strong',
		'i',
		'em',
		'u',
		's',
		'sub',
		'sup',
		'small',
		'mark',
		'code',
		'span',
		'br',
		...MATHML_TAGS
	],
	allowedAttributes: {
		...mathAttributes,
		'*': ['class', 'lang', 'dir', 'style']
	},
	allowedStyles
};

/** Block-level user content: paper abstracts and bodies, hub texts, notifications. */
export function sanitizeRichHtml(html: string | null | undefined): string {
	return sanitizeHtml(String(html ?? ''), RICH_POLICY);
}

/** Single-line user content such as paper titles: formatting and math only. */
export function sanitizeInlineHtml(html: string | null | undefined): string {
	return sanitizeHtml(String(html ?? ''), INLINE_POLICY);
}

/** Returns the URL only when it is an absolute http(s) URL; otherwise null. */
export function safeHttpUrl(value: unknown): string | null {
	if (typeof value !== 'string') return null;
	try {
		const url = new URL(value);
		return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
	} catch {
		return null;
	}
}
