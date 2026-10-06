// Copied from actors/shopify-store-monitor/src/normalize.ts. Keep in sync: npm run sync-shopify.
import type { ProductRecord, RawProduct, StoreInfo, Variant } from './types.js';

const toNumber = (v: string | null | undefined): number | null => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
};

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ' };

export function htmlToText(html: string | null): string | null {
    if (!html) return null;
    const text = html
        .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
        .replace(/<br\s*\/?>|<\/(p|div|li|h[1-6])>/gi, '\n')
        .replace(/<[^>]+>/g, '')
        .replace(/&(#?\w+);/g, (m, e: string) => ENTITIES[e.toLowerCase()] ?? m)
        .replace(/[ \t]+/g, ' ')
        .replace(/\n\s*\n+/g, '\n')
        .trim();
    return text || null;
}

export function normalizeTags(tags: string[] | string): string[] {
    const list = Array.isArray(tags) ? tags : tags.split(',');
    return list.map((t) => t.trim()).filter(Boolean);
}

export function normalizeVariant(v: RawProduct['variants'][number]): Variant {
    return {
        variantId: v.id,
        title: v.title,
        sku: v.sku || null,
        options: [v.option1, v.option2, v.option3].filter((o): o is string => o !== null && o !== ''),
        price: toNumber(v.price) ?? 0,
        // Stores send "0.00" when there is no compare-at price.
        compareAtPrice: (toNumber(v.compare_at_price) ?? 0) > 0 ? toNumber(v.compare_at_price) : null,
        available: Boolean(v.available),
        grams: v.grams,
    };
}

export function normalizeProduct(
    raw: RawProduct,
    store: StoreInfo,
    scrapedAt: string,
    opts: { includeDescription: boolean },
): ProductRecord {
    const variants = raw.variants.map(normalizeVariant);
    const prices = variants.map((v) => v.price);
    return {
        type: 'product',
        store: store.domain,
        storeName: store.name,
        currency: store.currency,
        productId: raw.id,
        title: raw.title,
        handle: raw.handle,
        url: `${store.origin}/products/${raw.handle}`,
        vendor: raw.vendor,
        productType: raw.product_type,
        tags: normalizeTags(raw.tags),
        description: opts.includeDescription ? htmlToText(raw.body_html) : null,
        available: variants.some((v) => v.available),
        priceMin: prices.length ? Math.min(...prices) : null,
        priceMax: prices.length ? Math.max(...prices) : null,
        variants,
        images: raw.images.map((i) => i.src),
        createdAt: raw.created_at,
        updatedAt: raw.updated_at,
        publishedAt: raw.published_at,
        scrapedAt,
    };
}

export interface Filters {
    vendor?: string;
    productType?: string;
}

export function matchesFilters(p: RawProduct, f: Filters): boolean {
    const eq = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
    if (f.vendor && !eq(p.vendor, f.vendor)) return false;
    if (f.productType && !eq(p.product_type, f.productType)) return false;
    return true;
}
