import { describe, expect, it } from 'vitest';
import { commitDelivered, diffSnapshots, type Snapshot } from '../src/diff.js';
import type { StoreInfo } from '../src/types.js';

const store: StoreInfo = { origin: 'https://s.com', domain: 's.com', name: 'S', currency: 'USD' };
const product = (variants: Record<string, [number, boolean]>, title = 'Tee') => ({
    title,
    handle: title.toLowerCase(),
    vendor: 'V',
    image: null,
    variants: Object.fromEntries(Object.entries(variants).map(([id, [price, available]]) => [id, { title: `v${id}`, sku: `sku${id}`, price, available }])),
});
const snap = (products: Snapshot['products']): Snapshot => ({ version: 1, takenAt: 't', products });

describe('diffSnapshots', () => {
    const prev = snap({ '1': product({ '11': [20, true], '12': [20, false] }), '2': product({ '21': [5, true] }, 'Hat') });
    const next = snap({ '1': product({ '11': [15, true], '12': [25, true] }), '3': product({ '31': [9, true] }, 'Sock') });
    const changes = diffSnapshots(prev, next, store, 'now');

    it('finds each change type, most useful first', () => {
        expect(changes.map((c) => [c.changeType, c.productId, c.variantId])).toEqual([
            ['price_drop', 1, 11],
            ['restock', 1, 12],
            ['new_product', 3, null],
            ['price_increase', 1, 12],
            ['removed_product', 2, null],
        ]);
    });

    it('records before and after values', () => {
        expect(changes[0]).toMatchObject({ previousPrice: 20, price: 15, sku: 'sku11', url: 'https://s.com/products/tee' });
        expect(changes[1]).toMatchObject({ previousAvailable: false, available: true });
        expect(changes[2]).toMatchObject({ price: 9, available: true, previousPrice: null });
        expect(changes[4]).toMatchObject({ previousPrice: 5, price: null, title: 'Hat' });
    });

    it('reports nothing when nothing changed, and ignores new variants', () => {
        const withVariant = snap({ ...prev.products, '1': product({ '11': [20, true], '12': [20, false], '13': [1, true] }) });
        expect(diffSnapshots(prev, prev, store, 'now')).toEqual([]);
        expect(diffSnapshots(prev, withVariant, store, 'now')).toEqual([]);
    });

    it('detects sold_out', () => {
        const sold = snap({ ...prev.products, '2': product({ '21': [5, false] }, 'Hat') });
        expect(diffSnapshots(prev, sold, store, 'now').map((c) => c.changeType)).toEqual(['sold_out']);
    });
});

describe('commitDelivered', () => {
    const prev = snap({ '1': product({ '11': [20, true], '12': [20, false] }), '2': product({ '21': [5, true] }, 'Hat') });
    const next = snap({ '1': product({ '11': [15, true], '12': [25, true] }), '3': product({ '31': [9, true] }, 'Sock') });
    const all = diffSnapshots(prev, next, store, 'now');

    it('returns next unchanged when everything was delivered', () => {
        expect(commitDelivered(prev, next, all, all.length)).toBe(next);
    });

    it('re-reports exactly the undelivered changes on the next run', () => {
        for (let delivered = 0; delivered <= all.length; delivered++) {
            const saved = commitDelivered(prev, next, all, delivered);
            // Identify a change by what it reports; context fields such as a price change's
            // availability may reflect changes that were already delivered.
            const key = (c: (typeof all)[number]) => {
                const priceChange = c.changeType.startsWith('price');
                const stockChange = c.changeType === 'restock' || c.changeType === 'sold_out';
                return [c.changeType, c.productId, c.variantId, priceChange ? [c.previousPrice, c.price] : null, stockChange ? [c.previousAvailable, c.available] : null];
            };
            const again = diffSnapshots(saved, next, store, 'now');
            expect(again.map(key)).toEqual(all.slice(delivered).map(key));
        }
    });
});
