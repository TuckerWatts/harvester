// Renders one subscriber's competitor changes as a self-contained HTML email.
// Pure: no I/O, so it can be tested with fixtures.

import type { ChangeRecord, ChangeType } from './shopify/types.js';

export interface StoreResult {
    domain: string;
    name: string | null;
    /** Changes since the previous run; empty on a store's first run. */
    changes: ChangeRecord[];
    /** True when this run only took the first snapshot (nothing to compare yet). */
    baseline: boolean;
    productCount: number;
    error: string | null;
}

const SECTIONS: { type: ChangeType; heading: string }[] = [
    { type: 'price_drop', heading: 'Price drops' },
    { type: 'new_product', heading: 'New products' },
    { type: 'restock', heading: 'Back in stock' },
    { type: 'price_increase', heading: 'Price increases' },
    { type: 'sold_out', heading: 'Sold out' },
    { type: 'removed_product', heading: 'Removed' },
];

/** Most rows shown per section per store; the rest are counted. */
const MAX_ROWS = 15;

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function money(n: number | null, currency: string | null): string {
    if (n === null) return '—';
    try {
        return new Intl.NumberFormat('en-US', { style: 'currency', currency: currency ?? 'USD' }).format(n);
    } catch {
        return `${n.toFixed(2)} ${currency ?? ''}`.trim();
    }
}

function pct(prev: number, next: number): string {
    if (!prev) return '';
    const p = Math.round(((next - prev) / prev) * 100);
    return p === 0 ? '' : ` (${p > 0 ? '+' : ''}${p}%)`;
}

function row(c: ChangeRecord): string {
    const name = c.variantTitle && c.variantTitle !== 'Default Title' ? `${c.title} — ${c.variantTitle}` : c.title;
    let detail: string;
    switch (c.changeType) {
        case 'price_drop':
        case 'price_increase':
            detail = `${money(c.previousPrice, c.currency)} → <b>${money(c.price, c.currency)}</b>${pct(c.previousPrice!, c.price!)}`;
            break;
        case 'new_product':
            detail = `${money(c.price, c.currency)}${c.available === false ? ' · not yet in stock' : ''}`;
            break;
        case 'restock':
        case 'sold_out':
            detail = money(c.price, c.currency);
            break;
        case 'removed_product':
            detail = `was ${money(c.previousPrice, c.currency)}`;
            break;
    }
    return `<tr><td style="padding:6px 0;border-bottom:1px solid #eee"><a href="${esc(c.url)}" style="color:#1a1a1a">${esc(name)}</a></td>`
        + `<td style="padding:6px 0 6px 12px;border-bottom:1px solid #eee;text-align:right;white-space:nowrap">${detail}</td></tr>`;
}

export function countChanges(stores: StoreResult[]): number {
    return stores.reduce((n, s) => n + s.changes.length, 0);
}

export function renderDigest(stores: StoreResult[], date: string): { subject: string; html: string } {
    const total = countChanges(stores);
    const drops = stores.reduce((n, s) => n + s.changes.filter((c) => c.changeType === 'price_drop').length, 0);
    const started = stores.some((s) => s.baseline);
    const subject = total === 0
        ? (started ? `Now watching your competitors · ${date}` : `No competitor changes · ${date}`)
        : `${total} competitor change${total === 1 ? '' : 's'}${drops ? `, ${drops} price drop${drops === 1 ? '' : 's'}` : ''} · ${date}`;

    const blocks = stores.map((s) => {
        const title = `<h2 style="font-size:17px;margin:28px 0 4px">${esc(s.name ?? s.domain)} <span style="font-weight:normal;color:#777;font-size:13px">${esc(s.domain)}</span></h2>`;
        if (s.error) return `${title}<p style="color:#a33;margin:4px 0">Couldn't check this store: ${esc(s.error)}</p>`;
        if (s.baseline) return `${title}<p style="color:#555;margin:4px 0">Now watching ${s.productCount} products. Changes start showing from the next digest.</p>`;
        if (!s.changes.length) return `${title}<p style="color:#555;margin:4px 0">No changes.</p>`;
        const parts = SECTIONS.map(({ type, heading }) => {
            const list = s.changes.filter((c) => c.changeType === type);
            if (!list.length) return '';
            const more = list.length > MAX_ROWS ? `<tr><td colspan="2" style="padding:6px 0;color:#777">…and ${list.length - MAX_ROWS} more</td></tr>` : '';
            return `<h3 style="font-size:14px;margin:16px 0 4px;color:#444">${heading} (${list.length})</h3>`
                + `<table style="width:100%;border-collapse:collapse;font-size:14px">${list.slice(0, MAX_ROWS).map(row).join('')}${more}</table>`;
        });
        return title + parts.join('');
    });

    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(subject)}</title></head>`
        + `<body style="margin:0;padding:24px;background:#fff;color:#1a1a1a;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif">`
        + `<div style="max-width:640px;margin:0 auto">`
        + `<p style="font-size:13px;color:#777;margin:0">Competitor digest · ${esc(date)}</p>`
        + `<h1 style="font-size:22px;margin:4px 0 0">${esc(subject.split(' · ')[0]!)}</h1>`
        + blocks.join('')
        + `<p style="font-size:12px;color:#999;margin-top:32px">Prices and stock come from each store's public product feed. Reply to this email to add or remove stores.</p>`
        + `</div></body></html>`;
    return { subject, html };
}
