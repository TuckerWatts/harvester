// Which filings a watchlist has already been sent, so scheduled runs return (and charge for) only new ones.
// Keyed by accession number with its filing date; entries older than the max lookback are pruned.

export type Delivered = Record<string, string>; // accessionNumber -> filingDate

export const KEEP_DAYS = 400;

export function unseen<T extends { accessionNumber: string }>(filings: T[], delivered: Delivered): T[] {
    return filings.filter((f) => !(f.accessionNumber in delivered));
}

export function markDelivered(delivered: Delivered, filings: { accessionNumber: string; filingDate: string }[], today: string): Delivered {
    const cutoff = addDays(today, -KEEP_DAYS);
    const out: Delivered = {};
    for (const [acc, date] of Object.entries(delivered)) if (date >= cutoff) out[acc] = date;
    for (const f of filings) out[f.accessionNumber] = f.filingDate;
    return out;
}

export function addDays(isoDate: string, days: number): string {
    const d = new Date(`${isoDate.slice(0, 10)}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
}
