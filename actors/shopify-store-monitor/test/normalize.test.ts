import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { htmlToText, matchesFilters, normalizeProduct, normalizeTags } from '../src/normalize.js';
import type { RawProduct, StoreInfo } from '../src/types.js';

const page = JSON.parse(readFileSync(new URL('./fixtures/products-page.json', import.meta.url), 'utf8')) as { products: RawProduct[] };
const store: StoreInfo = { origin: 'https://colourpop.com', domain: 'colourpop.com', name: 'ColourPop', currency: 'USD' };

describe('normalizeProduct', () => {
    const rec = normalizeProduct(page.products[0]!, store, '2026-09-24T00:00:00.000Z', { includeDescription: true });

    it('maps core fields and builds the product URL', () => {
        expect(rec).toMatchObject({
            type: 'product',
            store: 'colourpop.com',
            storeName: 'ColourPop',
            currency: 'USD',
            productId: 7661008683090,
            title: 'Carry the Universe',
            handle: 'carry-the-universe',
            url: 'https://colourpop.com/products/carry-the-universe',
            vendor: 'ColourPop',
            productType: 'Gloss Bundle + Bag',
            available: true,
            priceMin: 62,
            priceMax: 62,
        });
        expect(rec.images).toHaveLength(2);
        expect(rec.tags).toContain('lip-gloss');
    });

    it('parses prices as numbers and treats a 0.00 compare-at price as none', () => {
        expect(rec.variants[0]).toMatchObject({ variantId: 42739735986258, sku: 'Bundle-CarryTheUniverse', price: 62, compareAtPrice: null, available: true });
    });

    it('turns the HTML description into plain text, or omits it', () => {
        expect(rec.description).toMatch(/^Every gloss, plus somewhere to put them\./);
        expect(rec.description).not.toMatch(/<p>/);
        const lean = normalizeProduct(page.products[0]!, store, 'x', { includeDescription: false });
        expect(lean.description).toBeNull();
    });
});

describe('helpers', () => {
    it('htmlToText decodes entities and handles empty input', () => {
        expect(htmlToText('<p>A &amp; B</p><p>C</p>')).toBe('A & B\nC');
        expect(htmlToText('')).toBeNull();
        expect(htmlToText(null)).toBeNull();
    });

    it('normalizeTags accepts arrays and comma strings', () => {
        expect(normalizeTags('a, b,,c ')).toEqual(['a', 'b', 'c']);
        expect(normalizeTags(['x', ' '])).toEqual(['x']);
    });

    it('matchesFilters compares vendor and type case-insensitively', () => {
        const p = page.products[0]!;
        expect(matchesFilters(p, { vendor: 'colourpop' })).toBe(true);
        expect(matchesFilters(p, { vendor: 'other' })).toBe(false);
        expect(matchesFilters(p, { productType: 'gloss bundle + bag' })).toBe(true);
        expect(matchesFilters(p, {})).toBe(true);
    });
});
