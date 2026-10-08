import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Charger } from '../src/lib/charge.js';
import { TargetError } from '../src/lib/errors.js';
import type { Page } from '../src/fetch.js';
import { applyIgnore, checkPage, compileIgnore, parseTarget, snapshotKey, type Settings, type Snapshot } from '../src/monitor.js';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const html = (body: string): Page => ({ finalUrl: 'https://acme.test/pricing', contentType: 'text/html', body });

/** A fake run environment whose snapshot store survives between "runs". */
function world(budget = Infinity) {
    const store = new Map<string, Snapshot>();
    const lastChecked = new Map<string, string>();
    const charged: object[] = [];
    const free: object[] = [];
    let page: Page = html(fixture('pricing-v1.html'));
    let clock = Date.parse('2026-10-01T00:00:00Z');
    const run = async (settings: Partial<Settings> = {}, line = 'https://acme.test/pricing') => {
        const charger = new Charger('change', { room: () => budget - charged.length, push: async (items) => void charged.push(...items) });
        clock += 864e5;
        const s: Settings = { ignore: [], minChangeChars: 1, emitUnchanged: false, ...settings };
        const summary = await checkPage(parseTarget(line, s.defaultSelector), s, {
            fetchPage: async () => page,
            getSnapshot: async (k) => store.get(k) ?? null,
            setSnapshot: async (k, v) => void store.set(k, structuredClone(v)),
            lastChecked,
            charger,
            pushFree: async (row) => void free.push(row),
            now: () => new Date(clock),
        });
        return { summary, charger };
    };
    return { store, charged, free, run, setPage: (p: Page) => (page = p) };
}

describe('parseTarget', () => {
    it('reads "url | selector" lines and falls back to the default selector', () => {
        expect(parseTarget(' https://a.test/x | .price  ')).toEqual({ raw: 'https://a.test/x | .price', url: 'https://a.test/x', selector: '.price' });
        expect(parseTarget('https://a.test/x', 'main')).toEqual({ raw: 'https://a.test/x', url: 'https://a.test/x', selector: 'main' });
        expect(parseTarget('https://a.test/x').selector).toBeUndefined();
    });

    it('gives different snapshot keys per selector', () => {
        expect(snapshotKey(parseTarget('https://a.test/x'))).not.toBe(snapshotKey(parseTarget('https://a.test/x | .p')));
        expect(snapshotKey(parseTarget('https://a.test/x'))).toMatch(/^page-[0-9a-f]{32}$/);
    });
});

describe('ignore patterns', () => {
    it('deletes matches per line, case-insensitive, and drops emptied lines', () => {
        const ignore = compileIgnore(['last updated: .*', '\\d[\\d,]* teams']);
        expect(applyIgnore(['LAST UPDATED: May 1', 'We have 1,204 teams today', 'Plan'], ignore)).toEqual(['We have today', 'Plan']);
    });

    it('reports a bad regex clearly', () => {
        expect(() => compileIgnore(['(unclosed'])).toThrow(/not a valid regular expression/);
    });
});

describe('checkPage', () => {
    it('first run: emits a free baseline row and saves the snapshot', async () => {
        const w = world();
        const { summary } = await w.run();
        expect(summary.status).toBe('baseline');
        expect(w.charged).toHaveLength(0);
        expect(w.free).toHaveLength(1);
        expect(w.free[0]).toMatchObject({ type: 'baseline', url: 'https://acme.test/pricing', title: 'Pricing | Acme Analytics', lineCount: 13, checkedAt: '2026-10-02T00:00:00.000Z' });
        expect(w.store.size).toBe(1);
    });

    it('unchanged page: emits nothing by default, a free unchanged row with emitUnchanged', async () => {
        const w = world();
        await w.run();
        const { summary } = await w.run();
        expect(summary.status).toBe('unchanged');
        expect(w.free).toHaveLength(1);
        await w.run({ emitUnchanged: true });
        expect(w.free[1]).toMatchObject({ type: 'unchanged', previousCheckedAt: '2026-10-03T00:00:00.000Z', checkedAt: '2026-10-04T00:00:00.000Z' });
        expect(w.charged).toHaveLength(0);
        // Unchanged checks don't rewrite the snapshot (KV writes cost money); only the last-check map moves.
        expect([...w.store.values()][0]!.checkedAt).toBe('2026-10-02T00:00:00.000Z');
    });

    it('changed page: emits one charged change row with a bounded line diff', async () => {
        const w = world();
        await w.run();
        await w.run(); // unchanged check moves previousCheckedAt forward
        w.setPage(html(fixture('pricing-v2.html')));
        const { summary } = await w.run();
        expect(summary).toMatchObject({ status: 'changed', results: 1, message: '+3 lines, −3 lines' });
        expect(w.charged).toHaveLength(1);
        const row = w.charged[0] as Record<string, unknown>;
        expect(row).toMatchObject({
            type: 'change',
            url: 'https://acme.test/pricing',
            title: 'Pricing | Acme Analytics',
            checkedAt: '2026-10-04T00:00:00.000Z',
            previousCheckedAt: '2026-10-03T00:00:00.000Z',
            summary: '+3 lines, −3 lines',
            addedLines: ['Last updated: March 9, 2026 · 1,204 teams signed up this week', '$59 / month', 'Audit log'],
            removedLines: ['Last updated: March 3, 2026 · 1,204 teams signed up this week', 'Email support', '$49 / month'],
            addedCount: 3,
            removedCount: 3,
            linesTruncated: false,
            approximateDiff: false,
        });
        expect(row.changeRatio).toBeCloseTo(6 / 26, 4);
        expect(row.newTextHash).toMatch(/^[0-9a-f]{64}$/);
        expect(row.newTextHash).not.toBe(row.previousTextHash);
        // The new text is now the baseline: the next run is quiet.
        expect((await w.run()).summary.status).toBe('unchanged');
        expect(w.charged).toHaveLength(1);
    });

    it('ignore patterns suppress noise like dates and counters', async () => {
        const w = world();
        const ignore = compileIgnore(['last updated: [a-z]+ \\d+, \\d{4}', '[\\d,]+ teams signed up this week']);
        await w.run({ ignore });
        w.setPage(html(fixture('pricing-v1-noise.html')));
        expect((await w.run({ ignore })).summary.status).toBe('unchanged');
        // Without the patterns the same page counts as changed.
        expect((await w.run()).summary.status).toBe('changed');
    });

    it('below minChangeChars: no row, snapshot kept so small edits add up', async () => {
        const w = world();
        await w.run();
        w.setPage(html(fixture('pricing-v1.html').replace('$19', '$18')));
        expect((await w.run({ minChangeChars: 30 })).summary.status).toBe('unchanged');
        w.setPage(html(fixture('pricing-v1.html').replace('$19', '$18').replace('Unlimited dashboards', 'Unlimited dashboards and reports')));
        const { summary } = await w.run({ minChangeChars: 30 });
        expect(summary.status).toBe('changed');
        expect((w.charged[0] as { removedLines: string[] }).removedLines).toContain('$19 / month');
    });

    it('over the max charge: change held back and reported next run', async () => {
        const w = world(0);
        await w.run();
        w.setPage(html(fixture('pricing-v2.html')));
        const { summary, charger } = await w.run();
        expect(summary.status).toBe('skipped_budget');
        expect(charger.exhausted).toBe(true);
        expect(w.charged).toHaveLength(0);
        const stored = [...w.store.values()][0]!;
        expect(stored.lines).toContain('$49 / month');
    });

    it('per-URL selector watches only that part of the page', async () => {
        const w = world();
        const line = 'https://acme.test/pricing | .price';
        await w.run({}, line);
        expect(w.free[0]).toMatchObject({ type: 'baseline', selector: '.price', lineCount: 2 });
        w.setPage(html(fixture('pricing-v1.html').replace('Email support', 'Chat support')));
        expect((await w.run({}, line)).summary.status).toBe('unchanged');
        w.setPage(html(fixture('pricing-v2.html')));
        await w.run({}, line);
        expect(w.charged[0]).toMatchObject({ addedLines: ['$59 / month'], removedLines: ['$49 / month'] });
    });

    it('a selector that matches nothing is a selector_not_found TargetError, state untouched', async () => {
        const w = world();
        const err = await w.run({}, 'https://acme.test/pricing | .gone').catch((e) => e);
        expect(err).toBeInstanceOf(TargetError);
        expect(err.reason).toBe('selector_not_found');
        expect(w.store.size).toBe(0);
    });

    it('warns on a baseline with almost no text (likely a JavaScript app)', async () => {
        const w = world();
        w.setPage(html('<html><head><title>App</title></head><body><div id="root"></div><script src="/app.js"></script></body></html>'));
        await w.run();
        expect(w.free[0]).toMatchObject({ type: 'baseline', lineCount: 0 });
        expect((w.free[0] as { warning?: string }).warning).toMatch(/JavaScript/);
    });

    it('reads text/plain pages line by line', async () => {
        const w = world();
        w.setPage({ finalUrl: 'https://acme.test/robots.txt', contentType: 'text/plain', body: 'a\nb\n' });
        await w.run();
        w.setPage({ finalUrl: 'https://acme.test/robots.txt', contentType: 'text/plain', body: 'a\nc\n' });
        await w.run();
        expect(w.charged[0]).toMatchObject({ addedLines: ['c'], removedLines: ['b'] });
    });
});
