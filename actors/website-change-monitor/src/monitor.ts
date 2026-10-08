// Per-page check: extract text, compare with the stored snapshot, emit baseline / change / unchanged rows.
// Only "change" rows are charged. A snapshot is saved only after its row was delivered, so a change held back
// by the user's max charge is reported on the next run.

import { createHash } from 'node:crypto';
import type { Charger } from './lib/charge.js';
import { TargetError } from './lib/errors.js';
import type { TargetSummary } from './lib/runner.js';
import { diffLines } from './diff.js';
import { extractHtml, extractPlain, normalizeLine, SelectorError, type Extracted } from './extract.js';
import type { Page, Reason } from './fetch.js';

export const MAX_LINES_OUT = 50;
export const MAX_LINE_CHARS = 500;
/** Snapshot size cap (lines kept per page). Pages longer than this are compared on their first N lines. */
export const MAX_SNAPSHOT_LINES = 20_000;
export const THIN_TEXT_CHARS = 200;

export interface Target {
    /** The input line as the user typed it (used in error rows and the run summary). */
    raw: string;
    url: string;
    selector?: string;
}

export interface Snapshot {
    url: string;
    selector: string | null;
    title: string | null;
    lines: string[];
    /** When `lines` was captured. */
    checkedAt: string;
}

export interface Settings {
    defaultSelector?: string;
    excludeSelector?: string;
    ignore: RegExp[];
    minChangeChars: number;
    emitUnchanged: boolean;
}

export interface Deps {
    fetchPage: (url: string) => Promise<Page>;
    getSnapshot: (key: string) => Promise<Snapshot | null>;
    setSnapshot: (key: string, s: Snapshot) => Promise<void>;
    /** Last check time of any outcome, kept in one small record per run (cheaper than rewriting every snapshot). */
    lastChecked?: Map<string, string>;
    charger: Charger;
    /** Pushes rows that are not charged (baseline, unchanged). */
    pushFree: (row: object) => Promise<void>;
    now?: () => Date;
}

/** Parses "https://example.com/pricing" or "https://example.com/pricing | .price-table". */
export function parseTarget(line: string, defaultSelector?: string): Target {
    const raw = line.trim();
    const bar = raw.indexOf('|');
    const url = (bar === -1 ? raw : raw.slice(0, bar)).trim();
    const selector = (bar === -1 ? '' : raw.slice(bar + 1)).trim() || defaultSelector?.trim() || undefined;
    return { raw, url, selector };
}

/** Compiles ignore patterns (case-insensitive, applied per line). Throws with a readable message on a bad one. */
export function compileIgnore(patterns: string[]): RegExp[] {
    return patterns
        .map((p) => p.trim())
        .filter(Boolean)
        .map((p) => {
            try {
                return new RegExp(p, 'gi');
            } catch (err) {
                throw new Error(`Ignore pattern ${JSON.stringify(p)} is not a valid regular expression: ${(err as Error).message}`);
            }
        });
}

/** Applies ignore patterns: matches are deleted from each line; lines left empty are dropped. */
export function applyIgnore(lines: string[], ignore: RegExp[]): string[] {
    if (ignore.length === 0) return lines;
    const out: string[] = [];
    for (const line of lines) {
        let l = line;
        for (const re of ignore) l = l.replace(re, ' ');
        l = normalizeLine(l);
        if (l) out.push(l);
    }
    return out;
}

export function hashLines(lines: string[]): string {
    return createHash('sha256').update(lines.join('\n')).digest('hex');
}

/** Storage key for a page's snapshot: one per URL + selector + exclude selector. Ignore patterns apply at compare time. */
export function snapshotKey(t: Target, excludeSelector?: string): string {
    const id = JSON.stringify({ url: t.url, selector: t.selector ?? null, exclude: excludeSelector?.trim() || null });
    return `page-${createHash('sha256').update(id).digest('hex').slice(0, 32)}`;
}

const clip = (lines: string[]) => lines.slice(0, MAX_LINES_OUT).map((l) => (l.length > MAX_LINE_CHARS ? `${l.slice(0, MAX_LINE_CHARS)}…` : l));

export function extract(page: Page, t: Target, s: Settings): Extracted {
    if (!page.contentType.includes('html')) {
        if (t.selector) throw new TargetError<Reason>('selector_not_found', `${t.url} is not an HTML page (${page.contentType || 'unknown type'}), so a CSS selector can't be used.`);
        return extractPlain(page.body);
    }
    try {
        return extractHtml(page.body, { selector: t.selector, exclude: s.excludeSelector });
    } catch (err) {
        if (err instanceof SelectorError) throw new TargetError<Reason>('selector_not_found', `${err.message} (${t.url})`);
        throw err;
    }
}

export async function checkPage(t: Target, s: Settings, deps: Deps): Promise<TargetSummary> {
    const now = (deps.now ?? (() => new Date()))().toISOString();
    const page = await deps.fetchPage(t.url);
    const { title, lines: allLines } = extract(page, t, s);
    const lines = allLines.slice(0, MAX_SNAPSHOT_LINES);
    const key = snapshotKey(t, s.excludeSelector);
    const prev = await deps.getSnapshot(key);
    const snapshot: Snapshot = { url: t.url, selector: t.selector ?? null, title, lines, checkedAt: now };
    const filtered = applyIgnore(lines, s.ignore);
    const textHash = hashLines(filtered);
    const finalUrl = page.finalUrl !== t.url ? page.finalUrl : undefined;
    const base = { url: t.url, ...(finalUrl ? { finalUrl } : {}), selector: t.selector ?? null, title, checkedAt: now };

    if (!prev) {
        const charCount = filtered.reduce((n, l) => n + l.length, 0);
        const warning =
            charCount === 0 || (!t.selector && charCount < THIN_TEXT_CHARS)
                ? 'Very little text found. The page may build its content with JavaScript, which this Actor does not run, or the selector is too narrow.'
                : undefined;
        await deps.pushFree({
            type: 'baseline',
            ...base,
            textHash,
            lineCount: filtered.length,
            charCount,
            textPreview: filtered.join('\n').slice(0, 500),
            ...(warning ? { warning } : {}),
        });
        await deps.setSnapshot(key, snapshot);
        deps.lastChecked?.set(key, now);
        return { target: t.raw, status: 'baseline', results: 0, message: warning };
    }

    const before = applyIgnore(prev.lines, s.ignore);
    const last = deps.lastChecked?.get(key);
    const previousCheckedAt = last && last > prev.checkedAt ? last : prev.checkedAt;
    const unchanged = async (note?: string): Promise<TargetSummary> => {
        if (s.emitUnchanged) await deps.pushFree({ type: 'unchanged', ...base, previousCheckedAt, textHash });
        deps.lastChecked?.set(key, now);
        return { target: t.raw, status: 'unchanged', results: 0, message: note };
    };
    if (hashLines(before) === textHash) return unchanged();

    const d = diffLines(before, filtered);
    if (d.added.length + d.removed.length === 0) return unchanged();
    // Small changes don't replace the snapshot, so they add up and are reported once past the threshold.
    if (d.changedChars < s.minChangeChars) return unchanged(`${d.changedChars} changed characters, below minChangeChars (${s.minChangeChars}).`);

    const changeRatio = Math.round(((d.added.length + d.removed.length) / Math.max(1, before.length + filtered.length)) * 10_000) / 10_000;
    const row = {
        type: 'change',
        ...base,
        previousCheckedAt,
        previousTitle: prev.title !== title ? prev.title : undefined,
        summary: `+${d.added.length} line${d.added.length === 1 ? '' : 's'}, −${d.removed.length} line${d.removed.length === 1 ? '' : 's'}`,
        changeRatio,
        addedCount: d.added.length,
        removedCount: d.removed.length,
        addedLines: clip(d.added),
        removedLines: clip(d.removed),
        linesTruncated: d.added.length > MAX_LINES_OUT || d.removed.length > MAX_LINES_OUT,
        approximateDiff: d.approximate,
        newTextHash: textHash,
        previousTextHash: hashLines(before),
    };
    const pushed = await deps.charger.push([row]);
    if (pushed === 0) return { target: t.raw, status: 'skipped_budget', results: 0, message: 'Change held back by your max charge; it will be reported next run.' };
    await deps.setSnapshot(key, snapshot);
    deps.lastChecked?.set(key, now);
    return { target: t.raw, status: 'changed', results: 1, message: row.summary };
}
