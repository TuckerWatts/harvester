// Federal Register API v1 client and document normalization.
// Docs: https://www.federalregister.gov/developers/documentation/api/v1 (no API key).
// FederalRegister.gov limits programmatic access to its developer API; this Actor calls only /api/v1/.
// Pagination: up to 1,000 per page, and no more than 10,000 results per query (HTTP 400 past that).

import { TargetError, type BaseReason } from './lib/errors.js';
import type { PoliteClient } from './lib/http.js';

export const API_BASE = 'https://www.federalregister.gov/api/v1';
export const PAGE_SIZE = 1000;
export const MAX_RESULTS_PER_QUERY = 10_000;
export const MAX_LOOKBACK_DAYS = 365;

export type Reason = BaseReason | 'unavailable';

/** Input codes -> the API's type filter values and the type names it returns. */
export const DOC_TYPES = {
    RULE: 'Rule',
    PRORULE: 'Proposed Rule',
    NOTICE: 'Notice',
    PRESDOCU: 'Presidential Document',
} as const;
export type DocType = keyof typeof DOC_TYPES;
export const ALL_TYPES = Object.keys(DOC_TYPES) as DocType[];

/** Fields requested from the API (fields[]); everything the output needs, nothing more. */
export const FIELDS = [
    'document_number', 'title', 'type', 'subtype', 'abstract', 'action', 'dates', 'agencies',
    'publication_date', 'effective_on', 'comments_close_on', 'docket_ids', 'regulation_id_numbers',
    'significant', 'html_url', 'pdf_url', 'cfr_references', 'citation', 'topics',
    'executive_order_number', 'presidential_document_number', 'signing_date', 'comment_url',
] as const;

// ---- Raw API shapes ----

export interface RawAgency {
    raw_name?: string;
    name?: string;
    id?: number;
    slug?: string;
    parent_id?: number | null;
}
export interface RawDocument {
    document_number: string;
    title: string;
    type: string;
    subtype?: string | null;
    abstract?: string | null;
    action?: string | null;
    dates?: string | null;
    agencies?: RawAgency[];
    publication_date: string;
    effective_on?: string | null;
    comments_close_on?: string | null;
    docket_ids?: string[];
    regulation_id_numbers?: string[];
    significant?: boolean | null;
    html_url: string;
    pdf_url?: string | null;
    cfr_references?: { title?: number | null; part?: string | null; chapter?: string | null }[];
    citation?: string | null;
    topics?: string[];
    executive_order_number?: string | number | null;
    presidential_document_number?: string | null;
    signing_date?: string | null;
    comment_url?: string | null;
}
export interface SearchResponse {
    count: number;
    total_pages?: number;
    results?: RawDocument[];
}
export interface AgencyInfo {
    id: number;
    name: string;
    short_name?: string | null;
    slug: string;
    parent_id?: number | null;
}

// ---- Queries ----

export interface Query {
    /** Full-text search term in the API's syntax, or null for filters only. */
    term: string | null;
    agencies: string[];
    types: DocType[];
    /** Earliest publication date, YYYY-MM-DD. */
    since: string;
    significantOnly: boolean;
}

/** YYYY-MM-DD for `days` before `now` (UTC calendar date). The window includes that day. */
export function sinceDate(days: number, now = new Date()): string {
    const d = Math.min(Math.max(1, Math.floor(days)), MAX_LOOKBACK_DAYS);
    return new Date(now.getTime() - d * 864e5).toISOString().slice(0, 10);
}

export function parseKeyword(value: string): string {
    const v = value.replace(/\s+/g, ' ').trim();
    if (v.replace(/["|()\-\s]/g, '').length < 2) throw new TargetError<Reason>('invalid_input', `Keyword "${value}" is too short.`);
    return v;
}

export function searchUrl(q: Query, page = 1, perPage = PAGE_SIZE): string {
    const p = new URLSearchParams();
    for (const f of FIELDS) p.append('fields[]', f);
    if (q.term) p.set('conditions[term]', q.term);
    for (const a of q.agencies) p.append('conditions[agencies][]', a);
    // All four types selected is the same as no type filter; leaving it out keeps the URL short.
    if (q.types.length && q.types.length < ALL_TYPES.length) for (const t of q.types) p.append('conditions[type][]', t);
    p.set('conditions[publication_date][gte]', q.since);
    if (q.significantOnly) p.set('conditions[significant]', '1');
    p.set('order', 'newest');
    p.set('per_page', String(perPage));
    p.set('page', String(page));
    return `${API_BASE}/documents.json?${p.toString()}`;
}

// ---- Client ----

export class FederalRegister {
    constructor(private readonly http: PoliteClient, private readonly perPage = PAGE_SIZE) {}

    async getJson<T>(url: string): Promise<T> {
        const res = await this.http.get(url).catch((err: unknown) => {
            const status = err instanceof TargetError && /HTTP (5\d\d)/.exec(err.message)?.[1];
            if (status) throw new TargetError<Reason>('unavailable', `The Federal Register API is temporarily unavailable (HTTP ${status}). Try again later.`);
            throw err;
        });
        // When FederalRegister.gov flags traffic it redirects to a CAPTCHA page. We never try to get past it.
        const ctype = res.headers.get('content-type') ?? '';
        if (res.status === 401 || res.status === 403 || /unblock\./.test(res.url) || (res.ok && !ctype.includes('json'))) {
            await res.body?.cancel();
            throw new TargetError<Reason>('blocked', 'FederalRegister.gov refused the request (access check). This Actor does not bypass blocks; try again later.');
        }
        if (res.status === 400 || res.status === 404 || res.status === 422) {
            let detail = `HTTP ${res.status}`;
            try {
                const body = (await res.json()) as { message?: string; errors?: Record<string, string> };
                detail = body.errors ? Object.entries(body.errors).map(([k, v]) => `${k}: ${v}`).join('; ') : (body.message ?? detail);
            } catch {
                /* keep the status */
            }
            throw new TargetError<Reason>('invalid_input', `The Federal Register API rejected the query (${detail}).`);
        }
        if (!res.ok) {
            await res.body?.cancel();
            throw new TargetError<Reason>('network_error', `The Federal Register API returned HTTP ${res.status}.`);
        }
        try {
            return (await res.json()) as T;
        } catch {
            throw new TargetError<Reason>('network_error', 'The Federal Register API did not return valid JSON.');
        }
    }

    /** Documents matching `q`, newest first. The API returns at most 10,000 per query; `truncated` says when the cap was hit. */
    async search(q: Query): Promise<{ docs: RawDocument[]; count: number; truncated: boolean }> {
        const docs: RawDocument[] = [];
        let count = 0;
        const maxPages = Math.ceil(MAX_RESULTS_PER_QUERY / this.perPage);
        for (let page = 1; page <= maxPages; page++) {
            const r = await this.getJson<SearchResponse>(searchUrl(q, page, this.perPage));
            count = r.count ?? 0;
            const results = r.results ?? [];
            docs.push(...results);
            if (results.length < this.perPage || docs.length >= count) break;
        }
        return { docs, count, truncated: count >= MAX_RESULTS_PER_QUERY };
    }

    async agencies(): Promise<AgencyInfo[]> {
        return this.getJson<AgencyInfo[]>(`${API_BASE}/agencies.json`);
    }
}

// ---- Agencies ----

const norm = (s: string) => s.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, ' ').trim();

/** Matches each input to an agency by slug, full name, or short name (e.g. "EPA"). */
export function resolveAgencies(inputs: string[], all: AgencyInfo[]): { resolved: Map<string, string>; unknown: { input: string; suggestions: string[] }[] } {
    const resolved = new Map<string, string>();
    const unknown: { input: string; suggestions: string[] }[] = [];
    for (const input of inputs) {
        const n = norm(input);
        const hit =
            all.find((a) => a.slug === input.trim().toLowerCase()) ??
            all.find((a) => norm(a.slug) === n || norm(a.name) === n) ??
            all.find((a) => a.short_name && norm(a.short_name) === n);
        if (hit) {
            resolved.set(input, hit.slug);
            continue;
        }
        const words = n.split(' ').filter((w) => w.length > 2);
        const suggestions = words.length
            ? all.filter((a) => words.every((w) => norm(`${a.name} ${a.short_name ?? ''}`).includes(w))).slice(0, 5).map((a) => a.slug)
            : [];
        unknown.push({ input, suggestions });
    }
    return { resolved, unknown };
}

// ---- Normalization ----

export interface FrDocument {
    type: 'document';
    documentNumber: string;
    title: string;
    documentType: string;
    subtype: string | null;
    action: string | null;
    abstract: string | null;
    agencies: { name: string; slug: string | null }[];
    publicationDate: string;
    effectiveOn: string | null;
    commentsCloseOn: string | null;
    signingDate: string | null;
    dates: string | null;
    docketIds: string[];
    regulationIdNumbers: string[];
    significant: boolean | null;
    cfrReferences: string[];
    citation: string | null;
    executiveOrderNumber: string | null;
    topics: string[];
    matchedKeywords: string[];
    htmlUrl: string;
    pdfUrl: string | null;
    commentUrl: string | null;
}

/** The API's abstracts and dates text carry a few inline tags (e.g. PM<INF>2.5</INF>); return plain text. */
export function plainText(s: string | null | undefined): string | null {
    if (!s) return null;
    const t = s.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    return t || null;
}

const uniq = (xs: string[]) => [...new Set(xs)];

export function cfrRef(r: { title?: number | null; part?: string | null; chapter?: string | null }): string | null {
    if (!r.title) return null;
    if (r.part) return `${r.title} CFR ${r.part}`;
    if (r.chapter) return `${r.title} CFR Chapter ${r.chapter}`;
    return `${r.title} CFR`;
}

export function toDocument(raw: RawDocument, matchedKeywords: string[] = []): FrDocument {
    const agencies = (raw.agencies ?? [])
        .map((a) => ({ name: (a.name ?? a.raw_name ?? '').trim(), slug: a.slug ?? null }))
        .filter((a) => a.name);
    const eo = raw.executive_order_number;
    return {
        type: 'document',
        documentNumber: raw.document_number,
        title: raw.title.trim(),
        documentType: raw.type,
        subtype: raw.subtype ?? null,
        action: plainText(raw.action),
        abstract: plainText(raw.abstract),
        agencies: agencies.filter((a, i) => agencies.findIndex((b) => b.name === a.name) === i),
        publicationDate: raw.publication_date,
        effectiveOn: raw.effective_on ?? null,
        commentsCloseOn: raw.comments_close_on ?? null,
        signingDate: raw.signing_date ?? null,
        dates: plainText(raw.dates),
        docketIds: uniq(raw.docket_ids ?? []),
        regulationIdNumbers: uniq(raw.regulation_id_numbers ?? []),
        significant: raw.significant ?? null,
        cfrReferences: uniq((raw.cfr_references ?? []).map(cfrRef).filter((x): x is string => !!x)),
        citation: raw.citation ?? null,
        executiveOrderNumber: eo === null || eo === undefined || eo === '' ? null : String(eo),
        topics: raw.topics ?? [],
        matchedKeywords,
        htmlUrl: raw.html_url,
        pdfUrl: raw.pdf_url ?? null,
        commentUrl: raw.comment_url ?? null,
    };
}

/** Newest publication date first, then document number descending (later numbers were filed later). */
export function byNewest(a: { publicationDate: string; documentNumber: string }, b: { publicationDate: string; documentNumber: string }): number {
    return b.publicationDate.localeCompare(a.publicationDate) || b.documentNumber.localeCompare(a.documentNumber);
}

// ---- Merging and onlyNew ----

export type Found = Map<string, { raw: RawDocument; matched: string[] }>;

/** Adds one query's results; a document matched by several keywords is kept once and lists all of them. */
export function mergeResults(found: Found, docs: RawDocument[], keyword: string | null): Found {
    for (const raw of docs) {
        const hit = found.get(raw.document_number);
        if (hit) {
            if (keyword && !hit.matched.includes(keyword)) hit.matched.push(keyword);
        } else found.set(raw.document_number, { raw, matched: keyword ? [keyword] : [] });
    }
    return found;
}

/** Documents not delivered before (by document number), normalized, newest first. */
export function freshDocuments(found: Found, seen: Record<string, string>): FrDocument[] {
    return [...found.values()]
        .filter(({ raw }) => !(raw.document_number in seen))
        .map(({ raw, matched }) => toDocument(raw, matched))
        .sort(byNewest);
}
