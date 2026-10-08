// Recall sources and normalization.
// CPSC Recalls API: https://www.saferproducts.gov/RestWebServices/Recall?format=json&RecallDateStart=YYYY-MM-DD&RecallDateEnd=YYYY-MM-DD
//   (docs: https://www.cpsc.gov/Recalls/CPSC-Recalls-Application-Program-Interface-API-Information). One response, no paging.
// openFDA enforcement reports: https://open.fda.gov/apis/food/enforcement/ (same shape for drug and device).
//   Limits: 240 requests/min and 1,000/day per IP without a key; 120,000/day per key. Terms: https://open.fda.gov/terms/ (data is CC0).

import { TargetError, type BaseReason } from './lib/errors.js';
import type { PoliteClient } from './lib/http.js';

export type Source = 'cpsc' | 'fda-food' | 'fda-drug' | 'fda-device';
export const SOURCES: Source[] = ['cpsc', 'fda-food', 'fda-drug', 'fda-device'];
export type Reason = BaseReason | 'unavailable' | 'invalid_api_key';

export const CPSC_URL = 'https://www.saferproducts.gov/RestWebServices/Recall';
export const FDA_BASE = 'https://api.fda.gov';
export const FDA_PAGE_SIZE = 1000; // openFDA's maximum `limit`
export const FDA_MAX_SKIP = 25_000; // openFDA rejects larger `skip` values
export const MAX_LOOKBACK_DAYS = 365;

// ---- Raw API shapes (only what we read) ----

interface Named { Name?: string | null }
export interface RawCpsc {
    RecallID: number;
    RecallNumber: string;
    RecallDate: string;
    LastPublishDate?: string;
    Title?: string | null;
    Description?: string | null;
    URL?: string | null;
    ConsumerContact?: string | null; // dropped: can name people and phone numbers
    Products?: { Name?: string; Description?: string; Model?: string; Type?: string; NumberOfUnits?: string }[];
    Images?: { URL?: string; Caption?: string }[];
    Injuries?: Named[];
    Manufacturers?: Named[];
    Retailers?: Named[];
    Importers?: Named[];
    Distributors?: Named[];
    ManufacturerCountries?: { Country?: string }[];
    ProductUPCs?: ({ UPC?: string } | string)[];
    Hazards?: (Named & { HazardType?: string })[];
    Remedies?: Named[];
    RemedyOptions?: { Option?: string }[];
    Inconjunctions?: { URL?: string }[];
}

export interface RawFda {
    recall_number: string;
    event_id?: string;
    status?: string;
    classification?: string;
    product_type?: string;
    recalling_firm?: string;
    city?: string;
    state?: string;
    country?: string;
    voluntary_mandated?: string;
    distribution_pattern?: string;
    product_description?: string;
    product_quantity?: string;
    reason_for_recall?: string;
    recall_initiation_date?: string;
    center_classification_date?: string;
    termination_date?: string;
    report_date: string;
    code_info?: string;
    openfda?: { brand_name?: string[]; manufacturer_name?: string[]; product_ndc?: string[]; upc?: string[] };
}
export interface FdaResponse {
    meta?: { results?: { skip: number; limit: number; total: number } };
    results?: RawFda[];
    error?: { code: string; message: string };
}

// ---- Window ----

export interface Window { start: Date; end: Date }

/** Last `lookbackDays` days up to today (UTC), inclusive. */
export function windowFor(lookbackDays: number, now = new Date()): Window {
    const days = Math.min(Math.max(1, Math.floor(lookbackDays)), MAX_LOOKBACK_DAYS);
    const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    return { start: new Date(end.getTime() - days * 864e5), end };
}

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const ymdCompact = (d: Date) => ymd(d).replaceAll('-', '');

export function cpscUrl(win: Window): string {
    return `${CPSC_URL}?format=json&RecallDateStart=${ymd(win.start)}&RecallDateEnd=${ymd(win.end)}`;
}

export function fdaEndpoint(source: Exclude<Source, 'cpsc'>): string {
    return `${FDA_BASE}/${source.slice(4)}/enforcement.json`;
}

export function fdaUrl(source: Exclude<Source, 'cpsc'>, win: Window, skip = 0): string {
    const search = `report_date:[${ymdCompact(win.start)}+TO+${ymdCompact(win.end)}]`;
    return `${fdaEndpoint(source)}?search=${search}&sort=report_date:desc&limit=${FDA_PAGE_SIZE}&skip=${skip}`;
}

/** A stable public link to one enforcement record in openFDA (FDA has no per-recall web page). */
export function fdaRecordUrl(source: Exclude<Source, 'cpsc'>, recallNumber: string): string {
    return `${fdaEndpoint(source)}?search=recall_number:%22${encodeURIComponent(recallNumber)}%22`;
}

// ---- Client ----

export interface FetchOptions {
    hasApiKey: boolean;
}

export class RecallsClient {
    /** Set once openFDA refuses (quota or bad key), so the other FDA sources fail fast instead of burning quota. */
    fdaStopped?: TargetError<Reason>;

    constructor(private readonly cpscHttp: PoliteClient, private readonly fdaHttp: PoliteClient, private readonly opts: FetchOptions) {}

    async cpsc(win: Window): Promise<RawCpsc[]> {
        const res = await this.cpscHttp.get(cpscUrl(win)).catch((err) => {
            throw unavailable(err, 'The CPSC recalls API');
        });
        if (!res.ok) {
            await res.body?.cancel();
            throw new TargetError<Reason>(res.status === 403 ? 'blocked' : 'unavailable', `The CPSC recalls API returned HTTP ${res.status}. Try again later.`);
        }
        let data: unknown;
        try {
            data = await res.json();
        } catch {
            throw new TargetError<Reason>('unavailable', 'The CPSC recalls API did not return valid JSON. Try again later.');
        }
        if (!Array.isArray(data)) throw new TargetError<Reason>('unavailable', 'The CPSC recalls API returned an unexpected response. Try again later.');
        return data as RawCpsc[];
    }

    async fda(source: Exclude<Source, 'cpsc'>, win: Window): Promise<{ records: RawFda[]; total: number; truncated: boolean }> {
        const records: RawFda[] = [];
        let total = 0;
        for (let skip = 0; skip <= FDA_MAX_SKIP; skip += FDA_PAGE_SIZE) {
            const page = await this.fdaPage(fdaUrl(source, win, skip));
            total = page.meta?.results?.total ?? 0;
            const rows = page.results ?? [];
            records.push(...rows);
            if (rows.length < FDA_PAGE_SIZE || records.length >= total) break;
        }
        return { records, total, truncated: records.length < total };
    }

    private async fdaPage(url: string): Promise<FdaResponse> {
        if (this.fdaStopped) throw this.fdaStopped;
        let res: Response;
        try {
            res = await this.fdaHttp.get(url);
        } catch (err) {
            if (err instanceof TargetError && err.reason === 'rate_limited') throw this.stopFda('rate_limited', this.quotaMessage());
            throw unavailable(err, 'openFDA');
        }
        if (res.status === 429) {
            await res.body?.cancel();
            throw this.stopFda('rate_limited', this.quotaMessage());
        }
        let body: FdaResponse | undefined;
        try {
            body = (await res.json()) as FdaResponse;
        } catch {
            body = undefined;
        }
        // openFDA answers "no matches" with a 404.
        if (res.status === 404 && body?.error?.code === 'NOT_FOUND') return { results: [], meta: { results: { skip: 0, limit: 0, total: 0 } } };
        if (res.status === 401 || res.status === 403) {
            throw this.stopFda(this.opts.hasApiKey ? 'invalid_api_key' : 'blocked', this.opts.hasApiKey
                ? `openFDA rejected your API key (HTTP ${res.status}${body?.error?.message ? `: ${body.error.message}` : ''}). Check the key, or leave the field empty.`
                : `openFDA refused access (HTTP ${res.status}). Try again later.`);
        }
        if (body?.error?.code === 'OVER_RATE_LIMIT') throw this.stopFda('rate_limited', this.quotaMessage());
        if (!res.ok || !body) throw new TargetError<Reason>('unavailable', `openFDA returned HTTP ${res.status}${body?.error?.message ? `: ${body.error.message}` : ''}. Try again later.`);
        return body;
    }

    private quotaMessage(): string {
        return this.opts.hasApiKey
            ? 'openFDA rate limit reached for your API key (240 requests/minute, 120,000/day). Try again later.'
            : 'openFDA rate limit reached (HTTP 429). Without an API key openFDA allows 1,000 requests per day per IP address, shared with other users of the same IP. Add your own free openFDA API key (open.fda.gov/apis/authentication) or try again later.';
    }

    private stopFda(reason: Reason, message: string): TargetError<Reason> {
        this.fdaStopped = new TargetError<Reason>(reason, message);
        return this.fdaStopped;
    }
}

function unavailable(err: unknown, name: string): unknown {
    if (!(err instanceof TargetError)) return err;
    const status = /HTTP (\d{3})/.exec(err.message)?.[1];
    return new TargetError<Reason>(err.reason === 'rate_limited' ? 'rate_limited' : 'unavailable', `${name} is unavailable${status ? ` (HTTP ${status})` : ''}. Try again later.`);
}

// ---- Normalization ----

export interface Recall {
    type: 'recall';
    source: Source;
    agency: 'CPSC' | 'FDA';
    recallId: string;
    date: string; // CPSC recall date or FDA enforcement report date, YYYY-MM-DD
    title: string;
    productDescription: string | null;
    productTypes: string[];
    firms: string[];
    brands: string[];
    hazard: string | null;
    classification: string | null;
    status: string | null;
    distribution: string | null;
    quantity: string | null;
    remedy: string | null;
    remedyOptions: string[];
    injuries: string | null;
    manufacturedIn: string[];
    codeInfo: string | null;
    upcs: string[];
    ndcs: string[];
    firmLocation: string | null;
    voluntaryMandated: string | null;
    recallInitiationDate: string | null;
    images: string[];
    relatedNotices: string[];
    url: string;
    matchedKeywords: string[];
}

const MAX_LIST = 10;
const clean = (s?: string | null): string | null => {
    const t = s?.replace(/\s+/g, ' ').trim();
    return t ? t : null;
};
const uniq = (xs: (string | null | undefined)[]): string[] => [...new Set(xs.map((x) => clean(x)).filter((x): x is string => !!x))];
const joinNames = (xs?: Named[]): string | null => clean(uniq((xs ?? []).map((x) => x.Name)).join(' '));
/** "20260930" -> "2026-09-30" */
export const fdaDate = (s?: string): string | null => (s && /^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : null);
const stripSoldAt = (s: string) => s.replace(/^Sold (Online )?(Exclusively )?At:?\s*/i, '');

export function fromCpsc(r: RawCpsc): Recall {
    const products = r.Products ?? [];
    return {
        type: 'recall',
        source: 'cpsc',
        agency: 'CPSC',
        recallId: r.RecallNumber,
        date: r.RecallDate.slice(0, 10),
        title: clean(r.Title) ?? clean(products[0]?.Name) ?? `CPSC recall ${r.RecallNumber}`,
        productDescription: clean(r.Description) ?? clean(uniq(products.map((p) => p.Name)).join('; ')),
        productTypes: uniq(products.map((p) => p.Type)),
        firms: uniq([...(r.Manufacturers ?? []), ...(r.Importers ?? []), ...(r.Distributors ?? [])].map((x) => x.Name)),
        brands: [],
        hazard: joinNames(r.Hazards),
        classification: null,
        status: null,
        distribution: clean(uniq((r.Retailers ?? []).map((x) => x.Name && stripSoldAt(x.Name))).join(' ')),
        quantity: clean(uniq(products.map((p) => p.NumberOfUnits)).join('; ')),
        remedy: joinNames(r.Remedies),
        remedyOptions: uniq((r.RemedyOptions ?? []).map((o) => o.Option)),
        injuries: joinNames(r.Injuries),
        manufacturedIn: uniq((r.ManufacturerCountries ?? []).map((c) => c.Country)),
        codeInfo: clean(uniq(products.map((p) => p.Model)).join('; ')),
        upcs: uniq((r.ProductUPCs ?? []).map((u) => (typeof u === 'string' ? u : u.UPC))).slice(0, MAX_LIST * 5),
        ndcs: [],
        firmLocation: null,
        voluntaryMandated: null,
        recallInitiationDate: null,
        images: uniq((r.Images ?? []).map((i) => i.URL)).slice(0, MAX_LIST),
        relatedNotices: uniq((r.Inconjunctions ?? []).map((i) => i.URL)).slice(0, MAX_LIST),
        url: clean(r.URL) ?? `https://www.cpsc.gov/Recalls?search=${encodeURIComponent(r.RecallNumber)}`,
        matchedKeywords: [],
    };
}

const FDA_LABEL: Record<Exclude<Source, 'cpsc'>, string> = { 'fda-food': 'food', 'fda-drug': 'drug', 'fda-device': 'medical device' };

export function fromFda(source: Exclude<Source, 'cpsc'>, r: RawFda): Recall {
    const firm = clean(r.recalling_firm);
    const reason = clean(r.reason_for_recall);
    const cls = clean(r.classification);
    const title = `${cls ? `${cls} ` : ''}${FDA_LABEL[source]} recall${firm ? ` by ${firm}` : ''}${reason ? `: ${reason}` : ''}`;
    return {
        type: 'recall',
        source,
        agency: 'FDA',
        recallId: r.recall_number,
        date: fdaDate(r.report_date) ?? r.report_date,
        title: title.length > 300 ? `${title.slice(0, 297)}...` : title,
        productDescription: clean(r.product_description),
        productTypes: uniq([r.product_type]),
        firms: uniq([r.recalling_firm]),
        brands: uniq(r.openfda?.brand_name ?? []).slice(0, MAX_LIST),
        hazard: reason,
        classification: cls,
        status: clean(r.status),
        distribution: clean(r.distribution_pattern),
        quantity: clean(r.product_quantity),
        remedy: null,
        remedyOptions: [],
        injuries: null,
        manufacturedIn: [],
        codeInfo: clean(r.code_info),
        upcs: uniq(r.openfda?.upc ?? []).slice(0, MAX_LIST * 5),
        ndcs: uniq(r.openfda?.product_ndc ?? []).slice(0, MAX_LIST * 5),
        firmLocation: clean([r.city, r.state, r.country].filter((x) => clean(x)).join(', ')),
        voluntaryMandated: clean(r.voluntary_mandated),
        recallInitiationDate: fdaDate(r.recall_initiation_date),
        images: [],
        relatedNotices: [],
        url: fdaRecordUrl(source, r.recall_number),
        matchedKeywords: [],
    };
}

// ---- Keywords ----

export function parseKeywords(xs?: string[]): string[] {
    const out = new Map<string, string>();
    for (const x of xs ?? []) {
        const k = x.replace(/\s+/g, ' ').trim();
        if (k.length >= 2) out.set(k.toLowerCase(), k);
    }
    return [...out.values()];
}

/** Keywords (case-insensitive, any match) found in the title, product, firm, brand, hazard or product type. Empty keywords match everything. */
export function matchKeywords(r: Recall, keywords: string[]): string[] | null {
    if (keywords.length === 0) return [];
    const hay = [r.title, r.productDescription, r.hazard, r.codeInfo, ...r.firms, ...r.brands, ...r.productTypes].filter(Boolean).join('\n').toLowerCase();
    const hits = keywords.filter((k) => hay.includes(k.toLowerCase()));
    return hits.length ? hits : null;
}

/** Storage id for the delivered-recall memory. Recall numbers are unique per agency, not across sources. */
export const recallKey = (r: Pick<Recall, 'source' | 'recallId'>) => `${r.source}:${r.recallId}`;

/** Newest first; ties keep source order. */
export function sortRecalls(rs: Recall[]): Recall[] {
    return [...rs].sort((a, b) => b.date.localeCompare(a.date) || SOURCES.indexOf(a.source) - SOURCES.indexOf(b.source) || b.recallId.localeCompare(a.recallId));
}
