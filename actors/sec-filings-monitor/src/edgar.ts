// SEC EDGAR: resolve tickers/CIKs to companies and turn their submissions JSON into filing rows.
// Official public API: https://www.sec.gov/search-filings/edgar-application-programming-interfaces
// Fair access: at most 10 requests/second with a declared User-Agent.

import { TargetError, type BaseReason } from './lib/errors.js';
import type { PoliteClient } from './lib/http.js';
import { EIGHT_K_ITEMS } from './items.js';

export type Reason = BaseReason | 'individual_filer';

export interface Submissions {
    cik: string;
    entityType: string;
    sic: string;
    name: string;
    tickers: string[];
    filings: {
        recent: Record<'accessionNumber' | 'filingDate' | 'reportDate' | 'acceptanceDateTime' | 'form' | 'items' | 'primaryDocument' | 'primaryDocDescription', string[]> &
            Record<'size' | 'isXBRL', number[]>;
        files: { filingFrom: string; filingTo: string }[];
    };
}

export interface FilingRecord {
    type: 'filing';
    cik: string;
    ticker: string | null;
    companyName: string;
    form: string;
    filingDate: string;
    reportDate: string | null;
    acceptedAt: string | null;
    accessionNumber: string;
    items: string[];
    itemDescriptions: string[];
    description: string | null;
    documentUrl: string;
    filingIndexUrl: string;
    isXBRL: boolean;
    sizeBytes: number;
}

export interface Company {
    cik: string; // 10 digits, zero-padded
    input: string;
}

const TICKERS_URL = 'https://www.sec.gov/files/company_tickers.json';
const submissionsUrl = (cik: string) => `https://data.sec.gov/submissions/CIK${cik}.json`;

/** Forms an individual insider files. A filer with only these, and no SIC code or ticker, is treated as a person. */
const INDIVIDUAL_FORMS = /^(3|4|5|144|SC 13[DG]|SCHEDULE 13[DG])(\/A)?$/;

export const padCik = (cik: string | number) => String(cik).replace(/^0+/, '').padStart(10, '0');
const normTicker = (t: string) => t.trim().toUpperCase().replace(/\./g, '-');

export class Edgar {
    private tickers: Promise<Map<string, string>> | null = null;

    constructor(private readonly http: PoliteClient) {}

    private tickerMap(): Promise<Map<string, string>> {
        this.tickers ??= this.http.getJson<Record<string, { cik_str: number; ticker: string }>>(TICKERS_URL).then((data) => {
            const map = new Map<string, string>();
            for (const row of Object.values(data)) map.set(normTicker(row.ticker), padCik(row.cik_str));
            return map;
        });
        return this.tickers;
    }

    /** "AAPL", "brk.b", "320193" or "0000320193" -> zero-padded CIK. */
    async resolve(input: string): Promise<Company> {
        const s = input.trim();
        if (/^\d{1,10}$/.test(s)) return { cik: padCik(s), input: s };
        if (!/^[A-Za-z][A-Za-z0-9.\-]{0,9}$/.test(s)) {
            throw new TargetError<Reason>('invalid_input', `"${input}" is not a ticker (e.g. "AAPL") or a CIK number (e.g. "320193").`);
        }
        const cik = (await this.tickerMap()).get(normTicker(s));
        if (!cik) throw new TargetError<Reason>('not_found', `Ticker "${s}" is not in the SEC's ticker list. Try the company's CIK number instead.`);
        return { cik, input: s };
    }

    async submissions(cik: string): Promise<Submissions> {
        try {
            return await this.http.getJson<Submissions>(submissionsUrl(cik));
        } catch (err) {
            if (err instanceof TargetError && err.reason === 'not_found') {
                throw new TargetError<Reason>('not_found', `No EDGAR filer with CIK ${cik}.`);
            }
            throw err;
        }
    }
}

export function looksLikeIndividual(sub: Submissions): boolean {
    if (sub.entityType !== 'other' || sub.sic || sub.tickers.length > 0) return false;
    const forms = sub.filings.recent.form;
    return forms.length > 0 && forms.every((f) => INDIVIDUAL_FORMS.test(f));
}

export interface FilingFilter {
    formTypes: string[]; // upper-cased; empty = all forms
    includeAmendments: boolean;
    since: string; // YYYY-MM-DD, inclusive
}

export function matchesForm(form: string, filter: FilingFilter): boolean {
    if (filter.formTypes.length === 0) return true;
    const f = form.toUpperCase();
    if (filter.formTypes.includes(f)) return true;
    // "10-K" also matches "10-K/A" when amendments are included.
    return filter.includeAmendments && f.endsWith('/A') && filter.formTypes.includes(f.slice(0, -2));
}

/** Filing rows from the submissions "recent" block, newest first. */
export function toFilings(sub: Submissions, filter: FilingFilter): FilingRecord[] {
    const r = sub.filings.recent;
    const cik = padCik(sub.cik);
    const cikNum = cik.replace(/^0+/, '');
    const out: FilingRecord[] = [];
    for (let i = 0; i < r.accessionNumber.length; i++) {
        const filingDate = r.filingDate[i]!;
        if (filingDate < filter.since) continue;
        const form = r.form[i]!;
        if (!matchesForm(form, filter)) continue;
        const accession = r.accessionNumber[i]!;
        const folder = `https://www.sec.gov/Archives/edgar/data/${cikNum}/${accession.replace(/-/g, '')}`;
        const items = (r.items[i] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
        const doc = r.primaryDocument[i];
        out.push({
            type: 'filing',
            cik,
            ticker: sub.tickers[0] ?? null,
            companyName: sub.name,
            form,
            filingDate,
            reportDate: r.reportDate[i] || null,
            acceptedAt: r.acceptanceDateTime[i] || null,
            accessionNumber: accession,
            items,
            itemDescriptions: items.map((code) => EIGHT_K_ITEMS[code] ?? code),
            description: r.primaryDocDescription[i] || null,
            documentUrl: doc ? `${folder}/${doc}` : `${folder}/${accession}-index.htm`,
            filingIndexUrl: `${folder}/${accession}-index.htm`,
            isXBRL: r.isXBRL[i] === 1,
            sizeBytes: r.size[i] ?? 0,
        });
    }
    return out.sort((a, b) => (b.acceptedAt ?? b.filingDate).localeCompare(a.acceptedAt ?? a.filingDate));
}

/** True when the "recent" block may not reach back to `since` (older filings live in extra files we don't fetch). */
export function recentMayBeTruncated(sub: Submissions, since: string): boolean {
    const dates = sub.filings.recent.filingDate;
    const oldest = dates[dates.length - 1];
    return sub.filings.files.length > 0 && oldest !== undefined && oldest > since;
}
