import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Edgar, looksLikeIndividual, matchesForm, padCik, recentMayBeTruncated, toFilings, type Submissions } from '../src/edgar.js';
import { TargetError } from '../src/lib/errors.js';
import { PoliteClient, type FetchFn } from '../src/lib/http.js';

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')) as Submissions;
const apple = fixture('submissions-apple.json');
const person = fixture('submissions-individual.json');
const all = { formTypes: [], includeAmendments: true, since: '2000-01-01' };

describe('toFilings', () => {
    it('builds normalized rows with document links, newest first', () => {
        const rows = toFilings(apple, all);
        expect(rows).toHaveLength(40);
        const r = rows.find((f) => f.form === '8-K' && f.filingDate === '2026-07-30')!;
        expect(r).toMatchObject({
            type: 'filing',
            cik: '0000320193',
            ticker: 'AAPL',
            companyName: 'Apple Inc.',
            items: ['2.02', '9.01'],
            itemDescriptions: ['Results of Operations and Financial Condition', 'Financial Statements and Exhibits'],
        });
        expect(r.documentUrl).toMatch(/^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/320193\/\d{18}\/.+/);
        expect(r.filingIndexUrl).toMatch(/-index\.htm$/);
        const times = rows.map((f) => f.acceptedAt ?? f.filingDate);
        expect([...times].sort().reverse()).toEqual(times);
    });

    it('filters by form type, including amendments by default', () => {
        const forms = toFilings(apple, { ...all, formTypes: ['8-K'] }).map((f) => f.form);
        expect(forms).toContain('8-K');
        expect(forms).toContain('8-K/A');
        expect(new Set(forms)).toEqual(new Set(['8-K', '8-K/A']));
        const noAmend = toFilings(apple, { ...all, formTypes: ['8-K'], includeAmendments: false }).map((f) => f.form);
        expect(noAmend).not.toContain('8-K/A');
    });

    it('filters by date', () => {
        const rows = toFilings(apple, { ...all, since: '2026-09-01' });
        expect(rows.every((f) => f.filingDate >= '2026-09-01')).toBe(true);
        expect(rows.length).toBe(8);
    });
});

describe('matchesForm', () => {
    it('is case-insensitive via upper-cased filter and lets "10-K/A" be asked for directly', () => {
        expect(matchesForm('10-K/A', { ...all, formTypes: ['10-K/A'], includeAmendments: false })).toBe(true);
        expect(matchesForm('10-KT', { ...all, formTypes: ['10-K'] })).toBe(false);
    });
});

describe('looksLikeIndividual', () => {
    it('flags a person who only files insider forms', () => expect(looksLikeIndividual(person)).toBe(true));
    it('does not flag an operating company', () => expect(looksLikeIndividual(apple)).toBe(false));
    it('does not flag a fund manager with no SIC code', () => {
        const fund = { ...person, name: 'FUND MGR', filings: { ...person.filings, recent: { ...person.filings.recent, form: ['13F-HR', '4'] } } };
        expect(looksLikeIndividual(fund)).toBe(false);
    });
});

describe('recentMayBeTruncated', () => {
    it('is true only when older filing files exist and recent does not reach the since date', () => {
        expect(recentMayBeTruncated(apple, '2000-01-01')).toBe(true);
        expect(recentMayBeTruncated(apple, '2026-09-01')).toBe(false);
    });
});

describe('Edgar.resolve', () => {
    const tickers = { '0': { cik_str: 320193, ticker: 'AAPL' }, '1': { cik_str: 1067983, ticker: 'BRK-B' } };
    const fetchFn = (async () => new Response(JSON.stringify(tickers), { headers: { 'content-type': 'application/json' } })) as FetchFn;
    const edgar = new Edgar(new PoliteClient({ userAgent: 't', delayMs: 0, fetchFn }));

    it('resolves tickers, including dotted class shares', async () => {
        expect((await edgar.resolve('aapl')).cik).toBe('0000320193');
        expect((await edgar.resolve('BRK.B')).cik).toBe('0001067983');
    });
    it('accepts CIK numbers with or without padding', async () => {
        expect((await edgar.resolve('320193')).cik).toBe(padCik(320193));
        expect((await edgar.resolve('0000320193')).cik).toBe('0000320193');
    });
    it('rejects unknown tickers and junk with clear reasons', async () => {
        await expect(edgar.resolve('ZZZZZ')).rejects.toMatchObject({ reason: 'not_found' } satisfies Partial<TargetError>);
        await expect(edgar.resolve('not a ticker!')).rejects.toMatchObject({ reason: 'invalid_input' } satisfies Partial<TargetError>);
    });
});
