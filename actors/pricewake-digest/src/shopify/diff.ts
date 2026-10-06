// Copied from actors/shopify-store-monitor/src/diff.ts. Keep in sync: npm run sync-shopify.
// Change detection between two catalog snapshots.
//
// A snapshot keeps only what change mode compares. When the run's charge limit cuts
// delivery short, `commitDelivered` builds the next snapshot so that undelivered
// changes are detected again next run, and delivered ones are not billed twice.

import type { ChangeRecord, ChangeType, ProductRecord, StoreInfo } from './types.js';

export interface SnapVariant {
    title: string;
    sku: string | null;
    price: number;
    available: boolean;
}

export interface SnapProduct {
    title: string;
    handle: string;
    vendor: string;
    image: string | null;
    variants: Record<string, SnapVariant>;
}

export interface Snapshot {
    version: 1;
    takenAt: string;
    products: Record<string, SnapProduct>;
}

export function toSnapshot(products: ProductRecord[], takenAt: string): Snapshot {
    const out: Snapshot = { version: 1, takenAt, products: {} };
    for (const p of products) {
        const variants: Record<string, SnapVariant> = {};
        for (const v of p.variants) {
            variants[v.variantId] = { title: v.title, sku: v.sku, price: v.price, available: v.available };
        }
        out.products[p.productId] = { title: p.title, handle: p.handle, vendor: p.vendor, image: p.images[0] ?? null, variants };
    }
    return out;
}

// Order in which changes are delivered when the budget can't cover all of them.
const PRIORITY: Record<ChangeType, number> = {
    price_drop: 0,
    restock: 1,
    new_product: 2,
    price_increase: 3,
    sold_out: 4,
    removed_product: 5,
};

export function diffSnapshots(prev: Snapshot, next: Snapshot, store: StoreInfo, detectedAt: string): ChangeRecord[] {
    const changes: ChangeRecord[] = [];
    const base = (id: string, p: SnapProduct) => ({
        type: 'change' as const,
        store: store.domain,
        storeName: store.name,
        currency: store.currency,
        productId: Number(id),
        title: p.title,
        url: `${store.origin}/products/${p.handle}`,
        vendor: p.vendor,
        image: p.image,
        detectedAt,
    });
    const productLevel = (changeType: ChangeType, id: string, p: SnapProduct): ChangeRecord => {
        const vs = Object.values(p.variants);
        const prices = vs.map((v) => v.price);
        const price = prices.length ? Math.min(...prices) : null;
        const available = vs.some((v) => v.available);
        const isNew = changeType === 'new_product';
        return {
            ...base(id, p),
            changeType,
            variantId: null,
            variantTitle: null,
            sku: null,
            previousPrice: isNew ? null : price,
            price: isNew ? price : null,
            previousAvailable: isNew ? null : available,
            available: isNew ? available : null,
        };
    };

    for (const [id, p] of Object.entries(next.products)) {
        const old = prev.products[id];
        if (!old) {
            changes.push(productLevel('new_product', id, p));
            continue;
        }
        for (const [vid, v] of Object.entries(p.variants)) {
            const ov = old.variants[vid];
            if (!ov) continue; // new variant on an existing product: not a reported change
            const variant = (changeType: ChangeType): ChangeRecord => ({
                ...base(id, p),
                changeType,
                variantId: Number(vid),
                variantTitle: v.title,
                sku: v.sku,
                previousPrice: ov.price,
                price: v.price,
                previousAvailable: ov.available,
                available: v.available,
            });
            if (v.price < ov.price) changes.push(variant('price_drop'));
            else if (v.price > ov.price) changes.push(variant('price_increase'));
            if (v.available && !ov.available) changes.push(variant('restock'));
            else if (!v.available && ov.available) changes.push(variant('sold_out'));
        }
    }
    for (const [id, p] of Object.entries(prev.products)) {
        if (!next.products[id]) changes.push(productLevel('removed_product', id, p));
    }
    return changes.sort((a, b) => PRIORITY[a.changeType] - PRIORITY[b.changeType]);
}

/**
 * The snapshot to save after delivering only `delivered` of `all` changes.
 * Everything undelivered is rolled back to its previous state so it shows up again.
 */
export function commitDelivered(prev: Snapshot, next: Snapshot, all: ChangeRecord[], delivered: number): Snapshot {
    if (delivered >= all.length) return next;
    const out: Snapshot = structuredClone(next);
    for (const c of all.slice(delivered)) {
        const id = String(c.productId);
        switch (c.changeType) {
            case 'new_product':
                delete out.products[id];
                break;
            case 'removed_product':
                out.products[id] = structuredClone(prev.products[id]!);
                break;
            case 'price_drop':
            case 'price_increase': {
                const v = out.products[id]?.variants[String(c.variantId)];
                if (v) v.price = c.previousPrice!;
                break;
            }
            case 'restock':
            case 'sold_out': {
                const v = out.products[id]?.variants[String(c.variantId)];
                if (v) v.available = c.previousAvailable!;
                break;
            }
        }
    }
    return out;
}
