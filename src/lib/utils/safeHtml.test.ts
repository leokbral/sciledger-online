import { describe, expect, it } from 'vitest';
import { safeHttpUrl, sanitizeInlineHtml, sanitizeRichHtml } from './safeHtml';

describe('sanitizeRichHtml', () => {
	it('removes scripts, event handlers and javascript: URLs', () => {
		const html =
			'<p onclick="steal()">Hi<script>alert(1)</script></p>' +
			'<img src="x" onerror="alert(1)"><a href="javascript:alert(1)">link</a>' +
			'<iframe src="https://evil.example"></iframe>';

		const clean = sanitizeRichHtml(html);

		expect(clean).not.toMatch(/script|onclick|onerror|javascript:|iframe/i);
		expect(clean).toContain('<p>Hi</p>');
		expect(clean).toContain('<a>link</a>');
	});

	it('keeps DOCX paper content: MathML, images, tables and references', () => {
		const math =
			'<math xmlns="http://www.w3.org/1998/Math/MathML" display="block"><mfrac><mn>1</mn><mi mathvariant="normal">x</mi></mfrac></math>';
		const html =
			`<p>H<sub>2</sub>O ${math}</p>` +
			'<figure><img src="/api/images/abc" alt="Figure 1"><figcaption>Figure 1</figcaption></figure>' +
			'<table><thead><tr><th colspan="2">Head</th></tr></thead><tbody><tr><td>a</td><td>b</td></tr></tbody></table>' +
			'<ol><li id="ref-1">Reference</li></ol><a href="#ref-1">[1]</a>';

		const clean = sanitizeRichHtml(html);

		expect(clean).toContain(math);
		expect(clean).toContain('<img src="/api/images/abc" alt="Figure 1" />');
		expect(clean).toContain('<th colspan="2">Head</th>');
		expect(clean).toContain('<li id="ref-1">Reference</li>');
		expect(clean).toContain('<a href="#ref-1">[1]</a>');
	});

	it('allows data: images but not data: links', () => {
		const clean = sanitizeRichHtml(
			'<img src="data:image/png;base64,AAAA"><a href="data:text/html,<script>">x</a>'
		);

		expect(clean).toContain('src="data:image/png;base64,AAAA"');
		expect(clean).not.toContain('data:text/html');
	});

	it('keeps presentation styles but drops positioning and url()', () => {
		const clean = sanitizeRichHtml(
			'<span style="color: red; position: fixed; top: 0; background-color: url(https://evil.example/x)">t</span>'
		);

		expect(clean).toContain('color:red');
		expect(clean).not.toMatch(/position|top|url\(/);
	});

	it('adds rel="noopener noreferrer" to links opening a new tab', () => {
		expect(sanitizeRichHtml('<a href="https://example.com" target="_blank">x</a>')).toContain(
			'rel="noopener noreferrer"'
		);
	});
});

describe('sanitizeInlineHtml', () => {
	it('keeps inline formatting and math in titles but drops block markup', () => {
		const clean = sanitizeInlineHtml(
			'<p>CO<sub>2</sub> and <em>E. coli</em> <math><mi>x</mi></math></p><div onclick="x()">!</div>'
		);

		expect(clean).toBe('CO<sub>2</sub> and <em>E. coli</em> <math><mi>x</mi></math>!');
	});
});

describe('safeHttpUrl', () => {
	it('accepts only absolute http(s) URLs', () => {
		expect(safeHttpUrl('https://orcid.org/0000')).toBe('https://orcid.org/0000');
		expect(safeHttpUrl('javascript:alert(1)')).toBeNull();
		expect(safeHttpUrl('/relative')).toBeNull();
		expect(safeHttpUrl(undefined)).toBeNull();
	});
});
