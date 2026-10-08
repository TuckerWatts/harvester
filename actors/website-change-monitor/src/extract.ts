// Readable text from an HTML page: drop scripts, styles and (by default) site chrome like nav,
// header and footer, then flatten to one line per block element with whitespace normalized.

import * as cheerio from 'cheerio';
import type { AnyNode } from 'domhandler';

export interface Extracted {
    title: string | null;
    lines: string[];
}

/** Never readable text. Removed in every mode. */
const HARD_NOISE = 'script, style, noscript, template, svg, canvas, iframe, object, embed, link, meta, [hidden], [aria-hidden="true"]';
/** Site chrome. Removed only when no CSS selector is given (a selector is the user's explicit choice). */
const CHROME = 'nav, aside, [role="navigation"], [role="banner"], [role="contentinfo"], [role="complementary"], dialog';

const BLOCK = new Set([
    'address', 'article', 'aside', 'blockquote', 'br', 'caption', 'dd', 'details', 'div', 'dl', 'dt', 'fieldset',
    'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'li', 'main', 'ol',
    'option', 'p', 'pre', 'section', 'summary', 'table', 'tbody', 'thead', 'tfoot', 'tr', 'ul', 'body', 'html',
]);
const CELL = new Set(['td', 'th']);

export class SelectorError extends Error {}

/** Collapses all whitespace (including nbsp and zero-width spaces) to single spaces. */
export function normalizeLine(s: string): string {
    return s.replace(/[\s ​‌‍﻿]+/g, ' ').trim();
}

function textOf(nodes: AnyNode[]): string {
    let out = '';
    let inPre = 0;
    const walk = (node: AnyNode) => {
        if (node.type === 'text') {
            // Source line breaks are just whitespace in HTML; only <pre> keeps them.
            out += inPre > 0 ? node.data : node.data.replace(/\s+/g, ' ');
            return;
        }
        if (node.type !== 'tag' && node.type !== 'root') return;
        const name = 'name' in node ? node.name.toLowerCase() : '';
        const block = BLOCK.has(name);
        if (block) out += '\n';
        if (CELL.has(name)) out += ' \t ';
        if (name === 'img') {
            const alt = 'attribs' in node ? node.attribs.alt?.trim() : '';
            if (alt) out += ` ${alt} `;
        }
        if (name === 'pre' || name === 'textarea') inPre++;
        for (const child of 'children' in node ? node.children : []) walk(child as AnyNode);
        if (name === 'pre' || name === 'textarea') inPre--;
        if (block) out += '\n';
    };
    for (const n of nodes) walk(n);
    return out;
}

/** Splits flattened text into normalized, non-empty lines. */
export function toLines(text: string): string[] {
    return text.split(/\n+/).map(normalizeLine).filter(Boolean);
}

/**
 * Extracts readable text. With `selector`, only matching elements are read (all of them, in page order);
 * without, the page's single <main>/<article> if there is one, else <body> minus nav/header/footer.
 * `exclude` removes matching elements first (e.g. a cookie banner or "related posts" widget).
 * Throws SelectorError when a selector is invalid or matches nothing.
 */
export function extractHtml(html: string, opts: { selector?: string; exclude?: string } = {}): Extracted {
    const $ = cheerio.load(html);
    const title = normalizeLine($('title').first().text()) || normalizeLine($('meta[property="og:title"]').attr('content') ?? '') || null;
    $(HARD_NOISE).remove();
    if (opts.exclude) {
        try {
            $(opts.exclude).remove();
        } catch {
            throw new SelectorError(`"${opts.exclude}" is not a valid CSS selector (excludeSelector).`);
        }
    }
    let roots: AnyNode[];
    if (opts.selector) {
        let found;
        try {
            found = $(opts.selector);
        } catch {
            throw new SelectorError(`"${opts.selector}" is not a valid CSS selector.`);
        }
        if (found.length === 0) throw new SelectorError(`The CSS selector "${opts.selector}" matched nothing on the page.`);
        // Skip matches nested inside other matches so their text isn't counted twice.
        roots = found.filter((_, el) => $(el).parents().filter(opts.selector!).length === 0).toArray();
    } else {
        $(CHROME).remove();
        // Page-level header/footer only; an <article>'s own header (title, date) is content.
        $('header, footer')
            .filter((_, el) => $(el).closest('main, article, [role="main"]').length === 0)
            .remove();
        const main = $('main, [role="main"]');
        const articles = $('article');
        if (main.length === 1) roots = main.toArray();
        else if (main.length === 0 && articles.length === 1) roots = articles.toArray();
        else roots = $('body').toArray();
        if (roots.length === 0) roots = $.root().toArray();
    }
    return { title, lines: toLines(textOf(roots)) };
}

/** Plain-text bodies (text/plain, JSON, XML feeds): one line per non-empty line. */
export function extractPlain(body: string): Extracted {
    return { title: null, lines: toLines(body) };
}
