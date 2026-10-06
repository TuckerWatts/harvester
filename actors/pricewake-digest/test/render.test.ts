import { describe, expect, it } from 'vitest';
import type { ChangeRecord } from '../src/shopify/types.js';
import { money, renderDigest, type StoreResult } from '../src/render.js';

const change = (over: Partial<ChangeRecord>): ChangeRecord => ({
    type: 'change',
    store: 'rival.com',
    storeName: 'Rival',
    currency: 'USD',
    productId: 1,
    title: 'Trail Shoe',
    url: 'https://rival.com/products/trail-shoe',
    vendor: 'Rival',
    image: null,
    detectedAt: '2026-10-05T00:00:00Z',
    changeType: 'price_drop',
    variantId: 11,
    variantTitle: 'Size 9',
    sku: 'TS-9',
    previousPrice: 120,
    price: 90,
    previousAvailable: true,
    available: true,
    ...over,
});

const store = (over: Partial<StoreResult>): StoreResult => ({
    domain: 'rival.com', name: 'Rival', changes: [], baseline: false, productCount: 10, error: null, ...over,
});

describe('renderDigest', () => {
    it('summarizes counts in the subject and shows price moves with percent', () => {
        const { subject, html } = renderDigest([store({ changes: [change({}), change({ changeType: 'new_product', variantId: null, variantTitle: null, previousPrice: null, price: 40 })] })], '2026-10-05');
        expect(subject).toBe('2 competitor changes, 1 price drop · 2026-10-05');
        expect(html).toContain('Trail Shoe — Size 9');
        expect(html).toContain('$120.00 → <b>$90.00</b> (-25%)');
        expect(html).toContain('New products (1)');
    });

    it('explains baseline runs and errors instead of showing nothing', () => {
        const { subject, html } = renderDigest([
            store({ baseline: true, productCount: 42 }),
            store({ domain: 'notshopify.com', name: null, error: 'not a Shopify store' }),
        ], '2026-10-05');
        expect(subject).toBe('Now watching your competitors · 2026-10-05');
        expect(html).toContain('Now watching 42 products');
        expect(html).toContain("Couldn't check this store: not a Shopify store");
    });

    it('escapes product titles', () => {
        const { html } = renderDigest([store({ changes: [change({ title: '<script>x</script>' })] })], 'd');
        expect(html).not.toContain('<script>x');
    });

    it('caps long sections', () => {
        const many = Array.from({ length: 20 }, (_, i) => change({ variantId: i }));
        expect(renderDigest([store({ changes: many })], 'd').html).toContain('…and 5 more');
    });
});

it('says no changes on a quiet day', () => {
    expect(renderDigest([store({})], 'd').subject).toBe('No competitor changes · d');
});

describe('money', () => {
    it('falls back on unknown currency codes', () => {
        expect(money(5, 'XXX1')).toBe('5.00 XXX1');
    });
});
