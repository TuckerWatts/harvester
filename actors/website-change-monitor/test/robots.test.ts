import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { crawlDelaySec, isAllowed } from '../src/lib/robots.js';

const shopifyDefault = readFileSync(new URL('./fixtures/robots-shopify-default.txt', import.meta.url), 'utf8');

describe('isAllowed', () => {
    it('allows the catalog JSON under Shopify default robots.txt', () => {
        expect(isAllowed(shopifyDefault, '/products.json?limit=250&page=1', 'ShopifyStoreMonitor')).toBe(true);
        expect(isAllowed(shopifyDefault, '/collections/sale/products.json?limit=250&page=2', 'ShopifyStoreMonitor')).toBe(true);
    });

    it('respects Shopify default disallows', () => {
        expect(isAllowed(shopifyDefault, '/collections/all?sort_by=price', 'ShopifyStoreMonitor')).toBe(false);
    });

    it('honors a store that disallows products.json', () => {
        const txt = 'User-agent: *\nDisallow: /products.json\n';
        expect(isAllowed(txt, '/products.json?limit=250', 'ShopifyStoreMonitor')).toBe(false);
    });

    it('prefers a group naming our bot, and longest match wins', () => {
        const txt = 'User-agent: *\nDisallow: /\n\nUser-agent: ShopifyStoreMonitor\nDisallow: /admin\nAllow: /products.json\n';
        expect(isAllowed(txt, '/products.json', 'ShopifyStoreMonitor')).toBe(true);
        expect(isAllowed(txt, '/admin/x', 'ShopifyStoreMonitor')).toBe(false);
        expect(isAllowed(txt, '/products.json', 'OtherBot')).toBe(false);
    });

    it('supports $ anchors and empty files', () => {
        expect(isAllowed('User-agent: *\nDisallow: /*.json$\n', '/products.json', 'x')).toBe(false);
        expect(isAllowed('User-agent: *\nDisallow: /*.json$\n', '/products.json?page=1', 'x')).toBe(true);
        expect(isAllowed('', '/anything', 'x')).toBe(true);
    });
});

describe('crawlDelaySec', () => {
    it('prefers our own group, falls back to *, ignores junk', () => {
        const txt = 'User-agent: *\nCrawl-delay: 4\n\nUser-agent: TestBot\nCrawl-delay: 1.5\n';
        expect(crawlDelaySec(txt, 'TestBot')).toBe(1.5);
        expect(crawlDelaySec(txt, 'OtherBot')).toBe(4);
        expect(crawlDelaySec('User-agent: *\nCrawl-delay: soon', 'x')).toBeNull();
        expect(crawlDelaySec('', 'x')).toBeNull();
    });
});
