import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { extractHtml, extractPlain, SelectorError } from '../src/extract.js';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

describe('extractHtml', () => {
    const page = extractHtml(fixture('pricing-v1.html'));

    it('reads the title', () => {
        expect(page.title).toBe('Pricing | Acme Analytics');
    });

    it('keeps the main content as one line per block, whitespace normalized', () => {
        expect(page.lines).toEqual([
            'Simple pricing',
            'Last updated: March 3, 2026 · 1,204 teams signed up this week',
            'Starter',
            '$19 / month',
            '3 dashboards',
            'Email support',
            'Team',
            '$49 / month',
            'Unlimited dashboards',
            'SSO',
            'Feature Starter Team',
            'API access No Yes',
            'SOC 2 certified',
        ]);
    });

    it('drops scripts, styles, noscript, hidden elements, nav, header, footer and asides', () => {
        const text = page.lines.join('\n');
        for (const noise of ['dataLayer', 'color: red', 'Enable JavaScript', 'Secret A/B', 'Features', 'Log in', 'Related', 'All rights reserved', 'cookies']) {
            expect(text).not.toContain(noise);
        }
    });

    it('uses <body> when there are several articles, keeping each article header but not the page header/footer', () => {
        const { title, lines } = extractHtml(fixture('changelog.html'));
        expect(title).toBe('Changelog');
        expect(lines).toContain('v2.1.0');
        expect(lines).toContain('2026-09-30');
        expect(lines).toContain('Posted by the team');
        expect(lines).not.toContain('Top');
        expect(lines).not.toContain('Footer links');
    });

    it('reads only the CSS selector matches, in page order, without double-counting nested matches', () => {
        expect(extractHtml(fixture('pricing-v1.html'), { selector: '.price' }).lines).toEqual(['$19 / month', '$49 / month']);
        expect(extractHtml(fixture('changelog.html'), { selector: '.entry' }).lines).toEqual(['v1.9', 'nested']);
    });

    it('keeps nav when a selector explicitly asks for it', () => {
        expect(extractHtml(fixture('pricing-v1.html'), { selector: 'nav' }).lines).toEqual(['Features', 'Pricing']);
    });

    it('removes excludeSelector matches', () => {
        const { lines } = extractHtml(fixture('pricing-v1.html'), { exclude: '.compare, img' });
        expect(lines).not.toContain('API access No Yes');
        expect(lines).not.toContain('SOC 2 certified');
        expect(lines).toContain('SSO');
    });

    it('throws SelectorError for a selector that matches nothing or is invalid', () => {
        expect(() => extractHtml(fixture('pricing-v1.html'), { selector: '.nope' })).toThrow(SelectorError);
        expect(() => extractHtml(fixture('pricing-v1.html'), { selector: 'div[' })).toThrow(SelectorError);
    });

    it('treats source line breaks as spaces, but keeps them inside <pre>', () => {
        const { lines } = extractHtml('<body><p>Frequently asked\n   questions</p><pre>line one\nline two</pre></body>');
        expect(lines).toEqual(['Frequently asked questions', 'line one', 'line two']);
    });

    it('falls back to og:title', () => {
        expect(extractHtml('<html><head><meta property="og:title" content="OG"></head><body><p>x</p></body></html>').title).toBe('OG');
    });
});

describe('extractPlain', () => {
    it('splits into trimmed non-empty lines', () => {
        expect(extractPlain('a  b\r\n\n  c \n').lines).toEqual(['a b', 'c']);
    });
});
