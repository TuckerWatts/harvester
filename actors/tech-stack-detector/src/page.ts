// Fetching one homepage politely: robots.txt for "/", one GET following redirects, a bounded body read,
// and block/challenge pages reported as `blocked` (never retried with evasion).

import { TargetError, type BaseReason } from './lib/errors.js';
import type { FetchFn, PoliteClient } from './lib/http.js';

export type Reason = BaseReason | 'http_error';

export const MAX_HTML_BYTES = 1_500_000;

export interface Target {
    /** What the user typed. */
    input: string;
    /** Homepage URL to fetch, e.g. https://example.com/ */
    url: string;
    /** True when the user gave no scheme, so http:// may be tried if https:// can't connect. */
    schemeGuessed: boolean;
}

const HOST_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}[a-z0-9]$/i;

/** "Example.com", "www.example.com/shop", "https://example.com" -> homepage URL. Throws invalid_input. */
export function toTarget(raw: string): Target {
    const input = raw.trim();
    const schemeGuessed = !/^[a-z][a-z0-9+.-]*:\/\//i.test(input);
    let u: URL;
    try {
        u = new URL(schemeGuessed ? `https://${input}` : input);
    } catch {
        throw new TargetError<Reason>('invalid_input', `"${input}" is not a website URL or domain.`);
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new TargetError<Reason>('invalid_input', `"${input}" is not an http(s) URL.`);
    if (u.username || u.password) throw new TargetError<Reason>('invalid_input', `"${input}" contains credentials; only public pages are analyzed.`);
    const host = u.hostname.toLowerCase();
    if (!HOST_RE.test(host) || /^(?:localhost|.*\.local|.*\.internal)$/.test(host)) {
        throw new TargetError<Reason>('invalid_input', `"${input}" is not a public domain name.`);
    }
    return { input, url: `${u.protocol}//${u.host.toLowerCase()}/`, schemeGuessed };
}

export interface Page {
    finalUrl: string;
    statusCode: number;
    headers: Record<string, string>;
    cookieNames: string[];
    html: string;
    truncated: boolean;
    contentType: string | null;
}

const CHALLENGE_HEADER = 'x-tsd-challenge';

/**
 * Wraps fetch so bot-challenge responses come back as a plain 403 (no retries, reported as `blocked`)
 * instead of being retried like an ordinary 503.
 */
export function challengeAwareFetch(inner: FetchFn = fetch): FetchFn {
    return (async (input: Parameters<FetchFn>[0], init?: Parameters<FetchFn>[1]) => {
        const res = await inner(input, init);
        const vendor = challengeVendorFromHeaders(res.headers, res.status);
        if (!vendor) return res;
        await res.body?.cancel();
        return new Response(null, { status: 403, headers: { [CHALLENGE_HEADER]: vendor } });
    }) as FetchFn;
}

function challengeVendorFromHeaders(h: Headers, status: number): string | null {
    if (h.get('cf-mitigated')?.toLowerCase() === 'challenge') return 'Cloudflare';
    if ((status === 403 || status === 503 || status === 429) && /captcha-delivery\.com|datadome/i.test(h.get('x-datadome') ?? h.get('server') ?? '')) return 'DataDome';
    if (h.get('x-amzn-waf-action')?.toLowerCase() === 'challenge' || h.get('x-amzn-waf-action')?.toLowerCase() === 'captcha') return 'AWS WAF';
    return null;
}

/** Recognizes interstitial challenge / block pages served with HTTP 200 or 403. */
export function challengeVendorFromHtml(html: string): string | null {
    const head = html.slice(0, 20_000);
    if (/<title>\s*Just a moment\.\.\.\s*<\/title>/i.test(head) && /_cf_chl_opt|challenge-platform/.test(head)) return 'Cloudflare';
    if (/<title>\s*Attention Required! \| Cloudflare\s*<\/title>/i.test(head)) return 'Cloudflare';
    if (/Incapsula incident ID|_Incapsula_Resource/.test(head)) return 'Imperva';
    if (/geo\.captcha-delivery\.com|ct\.captcha-delivery\.com/.test(head)) return 'DataDome';
    if (/<title>\s*Access Denied\s*<\/title>/i.test(head) && /errors\.edgesuite\.net|Reference&#32;#|Reference #\d/.test(head)) return 'Akamai';
    if (/px-captcha|_pxAppId|captcha\.px-cdn\.net/.test(head) && /Press &amp; Hold|Press & Hold|Access to this page has been denied/i.test(head)) return 'HUMAN (PerimeterX)';
    if (/<title>\s*Human Verification\s*<\/title>/i.test(head) && /awswaf|aws-waf-token/i.test(head)) return 'AWS WAF';
    return null;
}

async function readBounded(res: Response, maxBytes: number): Promise<{ text: string; truncated: boolean }> {
    if (!res.body) return { text: '', truncated: false };
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    let truncated = false;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const room = maxBytes - total;
        if (value.byteLength >= room) {
            chunks.push(value.subarray(0, room));
            total += room;
            truncated = true;
            await reader.cancel();
            break;
        }
        chunks.push(value);
        total += value.byteLength;
    }
    const buf = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) {
        buf.set(c, off);
        off += c.byteLength;
    }
    return { text: decode(buf, res.headers.get('content-type')), truncated };
}

function decode(buf: Uint8Array, contentType: string | null): string {
    let charset = /charset=["']?([\w-]+)/i.exec(contentType ?? '')?.[1];
    if (!charset) {
        // <meta charset> in the first 2 KB.
        const head = new TextDecoder('latin1').decode(buf.subarray(0, 2048));
        charset = /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1];
    }
    try {
        return new TextDecoder(charset ?? 'utf-8').decode(buf);
    } catch {
        return new TextDecoder('utf-8').decode(buf);
    }
}

function cookieNames(h: Headers): string[] {
    const raw = typeof h.getSetCookie === 'function' ? h.getSetCookie() : [];
    const names = raw.map((c) => c.split('=', 1)[0]!.trim()).filter(Boolean);
    return [...new Set(names)];
}

function headerRecord(h: Headers): Record<string, string> {
    const out: Record<string, string> = {};
    h.forEach((v, k) => {
        if (k !== 'set-cookie') out[k.toLowerCase()] = v;
    });
    return out;
}

/** Fetches the homepage once. Checks robots.txt for "/" on the requested and the final origin. */
export async function fetchHomepage(http: PoliteClient, url: string, maxBytes = MAX_HTML_BYTES): Promise<Page> {
    if (!(await http.robotsAllow(url))) throw new TargetError<Reason>('robots_disallowed', `robots.txt on ${new URL(url).host} disallows the homepage; skipped.`);
    const res = await http.get(url, 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5');
    const finalUrl = res.url || url;
    const origin = new URL(url).origin;
    const vendor = res.headers.get(CHALLENGE_HEADER);
    if (vendor) throw new TargetError<Reason>('blocked', `${origin} answered with a ${vendor} bot challenge. This Actor does not bypass blocks.`);
    if (res.status === 401 || res.status === 403) {
        const { text } = await readBounded(res, 50_000).catch(() => ({ text: '' }));
        const v = challengeVendorFromHtml(text);
        throw new TargetError<Reason>('blocked', `${origin} refused access (HTTP ${res.status}${v ? `, ${v}` : ''}). This Actor does not bypass blocks.`);
    }
    if (res.status === 404 || res.status === 410) {
        await res.body?.cancel();
        throw new TargetError<Reason>('not_found', `${finalUrl} returned HTTP ${res.status}.`);
    }
    if (!res.ok) {
        await res.body?.cancel();
        throw new TargetError<Reason>('http_error', `${finalUrl} returned HTTP ${res.status}.`);
    }
    // Redirected to another origin (e.g. example.com -> www.example.com): that origin's robots.txt must allow it too.
    if (new URL(finalUrl).origin !== origin && !(await http.robotsAllow(finalUrl))) {
        await res.body?.cancel();
        throw new TargetError<Reason>('robots_disallowed', `${origin} redirects to ${new URL(finalUrl).origin}, whose robots.txt disallows ${new URL(finalUrl).pathname}; skipped.`);
    }
    const contentType = res.headers.get('content-type');
    const isHtml = !contentType || /html|xml/i.test(contentType);
    const headers = headerRecord(res.headers);
    const names = cookieNames(res.headers);
    if (!isHtml) {
        await res.body?.cancel();
        return { finalUrl, statusCode: res.status, headers, cookieNames: names, html: '', truncated: false, contentType };
    }
    const { text, truncated } = await readBounded(res, maxBytes);
    const v = challengeVendorFromHtml(text);
    if (v) throw new TargetError<Reason>('blocked', `${origin} served a ${v} bot-check page instead of the homepage. This Actor does not bypass blocks.`);
    return { finalUrl, statusCode: res.status, headers, cookieNames: names, html: text, truncated, contentType };
}
