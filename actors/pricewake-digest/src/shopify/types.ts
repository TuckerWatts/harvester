// Copied from actors/shopify-store-monitor/src/types.ts. Keep in sync: npm run sync-shopify.
// Shapes of Shopify's public storefront JSON and of our normalized output.

export interface RawVariant {
    id: number;
    title: string;
    option1: string | null;
    option2: string | null;
    option3: string | null;
    sku: string | null;
    available: boolean;
    price: string;
    compare_at_price: string | null;
    grams: number;
    created_at: string;
    updated_at: string;
}

export interface RawImage {
    id: number;
    src: string;
    alt?: string | null;
    width?: number;
    height?: number;
}

export interface RawProduct {
    id: number;
    title: string;
    handle: string;
    body_html: string | null;
    published_at: string | null;
    created_at: string;
    updated_at: string;
    vendor: string;
    product_type: string;
    tags: string[] | string;
    variants: RawVariant[];
    images: RawImage[];
    options?: { name: string; values: string[] }[];
}

export interface StoreInfo {
    /** Canonical origin, e.g. https://colourpop.com */
    origin: string;
    domain: string;
    name: string | null;
    currency: string | null;
}

export interface Variant {
    variantId: number;
    title: string;
    sku: string | null;
    options: string[];
    price: number;
    compareAtPrice: number | null;
    available: boolean;
    grams: number;
}

export interface ProductRecord {
    type: 'product';
    store: string;
    storeName: string | null;
    currency: string | null;
    productId: number;
    title: string;
    handle: string;
    url: string;
    vendor: string;
    productType: string;
    tags: string[];
    description: string | null;
    available: boolean;
    priceMin: number | null;
    priceMax: number | null;
    variants: Variant[];
    images: string[];
    createdAt: string;
    updatedAt: string;
    publishedAt: string | null;
    scrapedAt: string;
}

export type ChangeType = 'new_product' | 'removed_product' | 'price_drop' | 'price_increase' | 'restock' | 'sold_out';

export interface ChangeRecord {
    type: 'change';
    changeType: ChangeType;
    store: string;
    storeName: string | null;
    currency: string | null;
    productId: number;
    variantId: number | null;
    title: string;
    variantTitle: string | null;
    sku: string | null;
    url: string;
    vendor: string;
    image: string | null;
    previousPrice: number | null;
    price: number | null;
    previousAvailable: boolean | null;
    available: boolean | null;
    detectedAt: string;
}

export type StoreErrorReason =
    | 'invalid_url'
    | 'not_shopify'
    | 'password_protected'
    | 'json_disabled'
    | 'robots_disallowed'
    | 'blocked'
    | 'rate_limited'
    | 'collection_not_found'
    | 'network_error';

export interface StoreErrorRecord {
    type: 'store_error';
    store: string;
    reason: StoreErrorReason;
    message: string;
}

export class StoreError extends Error {
    constructor(public readonly reason: StoreErrorReason, message: string) {
        super(message);
        this.name = 'StoreError';
    }
}
