// Live smoke test against a small, stable set of public Shopify stores.
// Run with `npm run smoke`. Skipped in the normal unit test run.
import { describe, expect, it } from 'vitest';
import { normalizeProduct } from '../src/normalize.js';
import { normalizeStoreUrl, ShopifyClient } from '../src/shopify.js';
import { StoreError } from '../src/types.js';

const STORES = ['colourpop.com', 'allbirds.com', 'gymshark.com'];

describe.skipIf(!process.env.SMOKE)('live smoke', () => {
    for (const domain of STORES) {
        it(`reads ${domain}`, async () => {
            const client = new ShopifyClient(normalizeStoreUrl(domain));
            const store = await client.probe();
            expect(store.currency).toMatch(/^[A-Z]{3}$/);
            const first = await client.products().next();
            expect(first.done).toBe(false);
            const page = first.value!;
            expect(page.length).toBeGreaterThan(0);
            const rec = normalizeProduct(page[0]!, store, new Date().toISOString(), { includeDescription: true });
            expect(rec.productId).toBeTypeOf('number');
            expect(rec.url).toMatch(/^https:\/\/.+\/products\/.+/);
            expect(rec.variants.length).toBeGreaterThan(0);
            expect(rec.variants[0]!.price).toBeTypeOf('number');
        }, 60_000);
    }

    it('reports a non-Shopify site cleanly', async () => {
        const client = new ShopifyClient(normalizeStoreUrl('example.com'));
        await expect(client.probe()).rejects.toMatchObject({ reason: 'not_shopify' } satisfies Partial<StoreError>);
    }, 60_000);
});
