// Technology detection from one homepage response: headers, cookie names, meta tags,
// script/link/iframe URLs, inline script code, and raw HTML markers. Pure functions, no I/O.

import { CATEGORIES, SIGNATURES, type Category, type Signature } from './signatures.js';

export type Confidence = 'high' | 'medium';

export interface Technology {
    name: string;
    category: Category;
    confidence: Confidence;
    /** Short human-readable reason, e.g. "script src cdn.shopify.com/s/files/…". */
    evidence: string;
    version: string | null;
}

export interface PageSignals {
    /** Lowercase header name -> value. */
    headers: Record<string, string>;
    /** Cookie names only. Values are never read. */
    cookieNames: string[];
    html: string;
    /** Final URL, used to resolve relative asset URLs. */
    url: string;
}

interface Extracted {
    /** Meta name/property -> all contents (pages often have several generator tags). */
    meta: Map<string, string[]>;
    /** [kind, absolute URL] */
    assets: Array<[string, string]>;
    inlineScripts: string[];
    title: string | null;
}

const ATTR_RE = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
const MAX_INLINE_SCRIPTS = 400;
const MAX_ASSETS = 2000;

function attrs(tag: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const m of tag.matchAll(ATTR_RE)) {
        const k = m[1]!.toLowerCase();
        if (!(k in out)) out[k] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? '');
    }
    return out;
}

function decodeEntities(s: string): string {
    return s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#x2F;/gi, '/');
}

function resolve(href: string, base: string): string | null {
    const h = href.trim();
    if (!h || /^(?:data|javascript|mailto|tel|about|blob):/i.test(h)) return null;
    try {
        return new URL(h, base).href;
    } catch {
        return null;
    }
}

export function extract(html: string, baseUrl: string): Extracted {
    const meta = new Map<string, string[]>();
    const assets: Array<[string, string]> = [];
    const inlineScripts: string[] = [];
    // Drop HTML comments so commented-out tags don't count.
    const doc = html.replace(/<!--[\s\S]*?-->/g, ' ');

    for (const m of doc.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
        const a = attrs(m[1]!);
        if (a.src) {
            const u = resolve(a.src, baseUrl);
            if (u && assets.length < MAX_ASSETS) assets.push(['script src', u]);
        } else if (m[2]!.trim() && inlineScripts.length < MAX_INLINE_SCRIPTS) {
            inlineScripts.push(m[2]!);
        }
    }
    for (const m of doc.matchAll(/<link\b[^>]*>/gi)) {
        const a = attrs(m[0]);
        const u = a.href ? resolve(a.href, baseUrl) : null;
        // Resource hints only say the page may talk to a host; they are weaker evidence than a loaded asset.
        const hint = /\b(?:preconnect|dns-prefetch)\b/i.test(a.rel ?? '');
        if (u && assets.length < MAX_ASSETS) assets.push([hint ? 'link hint' : 'link href', u]);
    }
    for (const m of doc.matchAll(/<iframe\b[^>]*>/gi)) {
        const a = attrs(m[0]);
        const u = a.src ? resolve(a.src, baseUrl) : null;
        if (u && assets.length < MAX_ASSETS) assets.push(['iframe src', u]);
    }
    for (const m of doc.matchAll(/<meta\b[^>]*>/gi)) {
        const a = attrs(m[0]);
        const key = (a.name ?? a.property ?? '').toLowerCase();
        if (key && a.content !== undefined) meta.set(key, [...(meta.get(key) ?? []), a.content.trim()]);
    }
    const t = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(doc);
    const title = t ? decodeEntities(t[1]!).replace(/\s+/g, ' ').trim().slice(0, 300) || null : null;
    return { meta, assets, inlineScripts, title };
}

function short(s: string, max = 90): string {
    return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/** "https://cdn.shopify.com/s/files/1/x.js?v=1" -> "cdn.shopify.com/s/files/1/x.js" */
function displayUrl(u: string): string {
    try {
        const p = new URL(u);
        return short(p.host + p.pathname + (p.pathname.length < 20 && p.search ? p.search : ''));
    } catch {
        return short(u);
    }
}

/** A short snippet around the match, for inline-code and HTML evidence. */
function snippet(text: string, index: number, length: number): string {
    const s = text.slice(index, index + Math.min(length, 60)).replace(/\s+/g, ' ').trim();
    return short(s, 60);
}

function version(m: RegExpExecArray | RegExpMatchArray): string | null {
    const v = m[1];
    return v && /\d/.test(v) ? v : null;
}

interface Hit {
    sig: Signature;
    confidence: Confidence;
    evidence: string;
    version: string | null;
    count: number;
}

export function detect(signals: PageSignals, signatures: Signature[] = SIGNATURES): { technologies: Technology[]; title: string | null } {
    const ex = extract(signals.html, signals.url);
    const hits = new Map<string, Hit>();
    const add = (sig: Signature, confidence: Confidence, evidence: string, ver: string | null) => {
        const prev = hits.get(sig.name);
        if (!prev) {
            hits.set(sig.name, { sig, confidence, evidence, version: ver, count: 1 });
            return;
        }
        prev.count++;
        if (!prev.version && ver) prev.version = ver;
        if (prev.confidence === 'medium' && confidence === 'high') {
            prev.confidence = 'high';
            prev.evidence = evidence;
        }
    };
    // Lowercase once; asset matching is case-sensitive on path but hosts are lowercase anyway.
    const headers = signals.headers;

    for (const sig of signatures) {
        if (sig.headers) {
            for (const [h, re] of Object.entries(sig.headers)) {
                const v = headers[h];
                if (v === undefined) continue;
                const m = re.exec(v);
                if (m) add(sig, 'high', `header ${h}${v ? `: ${short(v, 50)}` : ''}`, version(m));
            }
        }
        if (sig.cookies) {
            for (const re of sig.cookies) {
                const name = signals.cookieNames.find((c) => re.test(c));
                if (name) add(sig, 'high', `cookie ${short(name, 50)}`, null);
            }
        }
        if (sig.meta) {
            for (const [k, re] of Object.entries(sig.meta)) {
                for (const v of ex.meta.get(k) ?? []) {
                    const m = re.exec(v);
                    if (m) {
                        add(sig, 'high', `meta ${k}: ${short(v, 50)}`, version(m));
                        break;
                    }
                }
            }
        }
        if (sig.assets) {
            for (const re of sig.assets) {
                let found = false;
                let hint: string | null = null;
                for (const [kind, u] of ex.assets) {
                    const m = re.exec(u);
                    if (!m) continue;
                    if (kind === 'link hint') {
                        hint ??= `link ${displayUrl(u)} (preconnect)`;
                        continue;
                    }
                    add(sig, 'high', `${kind} ${displayUrl(u)}`, version(m));
                    found = true;
                    break;
                }
                if (found) continue;
                for (const code of ex.inlineScripts) {
                    const m = re.exec(code);
                    if (m) {
                        add(sig, 'high', `inline script: ${snippet(code, m.index!, m[0].length + 30)}`, version(m));
                        found = true;
                        break;
                    }
                }
                if (!found && hint) add(sig, 'medium', hint, null);
            }
        }
        if (sig.html) {
            for (const re of sig.html) {
                const m = re.exec(signals.html);
                if (m) add(sig, 'medium', `html: ${snippet(signals.html, m.index, m[0].length)}`, version(m));
            }
        }
    }

    // Two independent signals make a medium hit high.
    for (const h of hits.values()) if (h.count >= 2) h.confidence = 'high';

    // Implied technologies (Next.js -> React). Never downgrade a direct hit.
    const byName = new Map(signatures.map((s) => [s.name, s]));
    const queue = [...hits.values()];
    while (queue.length) {
        const h = queue.shift()!;
        for (const name of h.sig.implies ?? []) {
            if (hits.has(name)) continue;
            const sig = byName.get(name);
            if (!sig) continue;
            const implied: Hit = { sig, confidence: h.confidence, evidence: `implied by ${h.sig.name}`, version: null, count: 1 };
            hits.set(name, implied);
            queue.push(implied);
        }
    }

    const order = new Map(CATEGORIES.map((c, i) => [c, i]));
    const technologies = [...hits.values()]
        .map((h): Technology => ({ name: h.sig.name, category: h.sig.category, confidence: h.confidence, evidence: h.evidence, version: h.version }))
        .sort((a, b) => order.get(a.category)! - order.get(b.category)! || a.name.localeCompare(b.name));
    return { technologies, title: ex.title };
}

/** Category -> technology names, only for categories with at least one hit. */
export function summarize(techs: Technology[]): Partial<Record<Category, string[]>> {
    const out: Partial<Record<Category, string[]>> = {};
    for (const t of techs) (out[t.category] ??= []).push(t.name);
    return out;
}

const PLATFORM_ORDER: Category[] = ['ecommerce', 'site-builder', 'cms', 'static-site-generator'];
// Plugins and add-ons that should not be reported as "the" platform when their host is present.
const ADDONS = new Set(['Elementor', 'Divi', 'ReCharge', 'Squarespace Commerce']);

/** The main site platform (e-commerce first, then site builder, CMS, static site generator), or null. */
export function primaryPlatform(techs: Technology[]): string | null {
    for (const cat of PLATFORM_ORDER) {
        const t = techs.find((x) => x.category === cat && !ADDONS.has(x.name));
        if (t) return t.name;
    }
    return null;
}
