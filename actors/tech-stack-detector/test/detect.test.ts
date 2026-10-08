import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { detect, extract, primaryPlatform, summarize, type Technology } from '../src/detect.js';
import { CATEGORIES, SIGNATURES } from '../src/signatures.js';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const names = (ts: Technology[]) => ts.map((t) => t.name).sort();
const find = (ts: Technology[], name: string) => ts.find((t) => t.name === name);

describe('signature database', () => {
    it('has unique names, known categories, resolvable implies, and no stateful regexes', () => {
        const seen = new Set<string>();
        for (const s of SIGNATURES) {
            expect(seen.has(s.name), s.name).toBe(false);
            seen.add(s.name);
            expect(CATEGORIES).toContain(s.category);
            const res = [...Object.values(s.headers ?? {}), ...Object.values(s.meta ?? {}), ...(s.cookies ?? []), ...(s.assets ?? []), ...(s.html ?? [])];
            for (const re of res) expect(re.global || re.sticky, `${s.name} ${re}`).toBe(false);
        }
        for (const s of SIGNATURES) for (const i of s.implies ?? []) expect(seen.has(i), `${s.name} implies ${i}`).toBe(true);
        expect(SIGNATURES.length).toBeGreaterThanOrEqual(150);
    });
});

describe('extract', () => {
    it('reads script/link/iframe URLs, meta, title; ignores comments; resolves relative URLs', () => {
        const ex = extract(fixture('wordpress.html'), 'https://acme-bakery.example/');
        expect(ex.title).toBe('Acme Bakery – Fresh bread daily'.replace('–', '&#8211;'));
        expect(ex.meta.get('generator')).toEqual(['WordPress 6.6.2', 'WooCommerce 9.3.1', 'Elementor 3.24.0; features: e_font_icon_svg']);
        expect(ex.assets.some(([k, u]) => k === 'script src' && u.startsWith('https://js.stripe.com/'))).toBe(true);
        expect(ex.assets.some(([, u]) => u.includes('intercom'))).toBe(false);
        const next = extract(fixture('nextjs.html'), 'https://launchpad.example/');
        expect(next.assets.some(([, u]) => u === 'https://launchpad.example/_next/static/chunks/webpack-abc.js')).toBe(true);
    });
});

describe('detect', () => {
    it('Shopify store', () => {
        const { technologies: t, title } = detect({
            headers: { server: 'cloudflare', 'cf-ray': '8a-SJC', 'x-shopid': '123', 'powered-by': 'Shopify' },
            cookieNames: ['_shopify_y', 'localization'],
            html: fixture('shopify.html'),
            url: 'https://example-outfitters.com/',
        });
        expect(title).toContain('Example Outfitters');
        for (const n of ['Shopify', 'Cloudflare', 'Google Analytics 4', 'Meta Pixel', 'Klaviyo', 'Klarna', 'Judge.me', 'Gorgias', 'Google Fonts', 'Shop Pay'])
            expect(names(t), n).toContain(n);
        const shopify = find(t, 'Shopify')!;
        expect(shopify.confidence).toBe('high');
        expect(shopify.category).toBe('ecommerce');
        expect(find(t, 'Meta Pixel')!.evidence).toMatch(/connect\.facebook\.net/);
        expect(primaryPlatform(t)).toBe('Shopify');
        expect(summarize(t).payments).toEqual(expect.arrayContaining(['Klarna', 'Shop Pay']));
    });

    it('WordPress + WooCommerce, with versions, implied PHP, no commented-out tags', () => {
        const { technologies: t } = detect({ headers: { server: 'nginx/1.24.0', 'x-powered-by': 'PHP/8.2.10' }, cookieNames: [], html: fixture('wordpress.html'), url: 'https://acme-bakery.example/' });
        expect(names(t)).toEqual(
            ['Contact Form 7', 'CookieYes', 'Elementor', 'Google Tag Manager', 'jQuery', 'Nginx', 'PHP', 'Stripe', 'Tawk.to', 'WooCommerce', 'WordPress'].sort(),
        );
        expect(find(t, 'WordPress')!.version).toBe('6.6.2');
        expect(find(t, 'WooCommerce')!.version).toBe('9.3.1');
        expect(find(t, 'Nginx')!.version).toBe('1.24.0');
        expect(find(t, 'PHP')!.version).toBe('8.2.10');
        expect(find(t, 'Tawk.to')!.evidence).toMatch(/^inline script/);
        expect(primaryPlatform(t)).toBe('WooCommerce');
    });

    it('Next.js on Vercel', () => {
        const { technologies: t } = detect({ headers: { server: 'Vercel', 'x-vercel-id': 'sfo1::abc', 'x-nextjs-cache': 'HIT' }, cookieNames: [], html: fixture('nextjs.html'), url: 'https://launchpad.example/' });
        for (const n of ['Next.js', 'React', 'Vercel', 'Vercel Analytics', 'Stripe', 'Segment', 'Intercom', 'Datadog RUM', 'Optimizely', 'OneTrust', 'Sentry']) expect(names(t), n).toContain(n);
        expect(find(t, 'React')!.evidence).toBe('implied by Next.js');
        expect(primaryPlatform(t)).toBeNull();
    });

    it('Webflow site', () => {
        const { technologies: t } = detect({ headers: {}, cookieNames: [], html: fixture('webflow.html'), url: 'https://www.studio.example/' });
        for (const n of ['Webflow', 'Adobe Fonts', 'jQuery', 'Google Analytics 4', 'jsDelivr', 'Calendly', 'Cookiebot', 'Vimeo', 'LinkedIn Insight Tag', 'Microsoft Clarity', 'Hotjar'])
            expect(names(t), n).toContain(n);
        expect(find(t, 'jQuery')!.version).toBe('3.5.1');
        expect(find(t, 'Vimeo')!.evidence).toMatch(/^iframe src player\.vimeo\.com/);
        expect(primaryPlatform(t)).toBe('Webflow');
    });

    it('no false positives on a plain page that only mentions technologies in text and links', () => {
        const { technologies: t } = detect({ headers: { 'content-type': 'text/html' }, cookieNames: [], html: fixture('plain.html'), url: 'https://plain.example/' });
        expect(t).toEqual([]);
    });

    it('a preconnect hint alone is medium confidence', () => {
        const html = '<head><link rel="preconnect" href="https://cdn.shopify.com"><link rel="dns-prefetch" href="//js.stripe.com"></head>';
        const { technologies: t } = detect({ headers: {}, cookieNames: [], html, url: 'https://x.example/' });
        expect(t.map((x) => [x.name, x.confidence])).toEqual([['Shopify', 'medium'], ['Stripe', 'medium']]);
    });

    it('reads cookie names only and matches them exactly', () => {
        const { technologies: t } = detect({ headers: {}, cookieNames: ['PHPSESSID', 'my_PHPSESSID_copy', 'hubspotutk'], html: '', url: 'https://x.example/' });
        expect(names(t)).toEqual(['HubSpot', 'PHP']);
        expect(find(t, 'PHP')!.evidence).toBe('cookie PHPSESSID');
    });

    it('header patterns are anchored (Apache-Coyote is not Apache HTTP Server)', () => {
        const { technologies: t } = detect({ headers: { server: 'Apache-Coyote/1.1' }, cookieNames: [], html: '', url: 'https://x.example/' });
        expect(t).toEqual([]);
    });

    it('a medium HTML marker plus another signal becomes high', () => {
        const html = '<html><body><div id="___gatsby"></div></body></html>';
        expect(find(detect({ headers: {}, cookieNames: [], html, url: 'https://g.example/' }).technologies, 'Gatsby')!.confidence).toBe('medium');
        const both = html.replace('<html>', '<html><head><meta name="generator" content="Gatsby 5.13.0"></head>');
        const g = find(detect({ headers: {}, cookieNames: [], html: both, url: 'https://g.example/' }).technologies, 'Gatsby')!;
        expect(g.confidence).toBe('high');
        expect(g.version).toBe('5.13.0');
    });
});
