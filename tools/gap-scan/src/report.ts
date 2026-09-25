import { type Niche, type ActorRow, whyGap, round, ACTIVE_MIN_USERS } from './score.js';

const pct = (x: number | null) => (x == null ? 'n/a' : `${Math.round(x * 100)}%`);
const date = (s?: string | null) => (s ? s.slice(0, 10) : s === null ? 'unknown' : '—');
const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();

function incumbentRow(r: ActorRow): string {
    const rating = r.rating == null ? `— (${r.reviews} reviews)` : `${r.rating.toFixed(1)}★ (${r.reviews})`;
    return `| [${esc(r.title).slice(0, 60)}](${r.url}) | ${r.users30d.toLocaleString()} | ${rating} | ${pct(r.failRate)} | ${esc(r.price)} | ${date(r.lastBuildAt)} |`;
}

export interface ReportInput {
    date: string;
    catalogSize: number;
    ranked: Niche[];
    excluded: Niche[];
    top: number;
    spotlights: { title: string; niche: Niche | undefined; note?: string }[];
}

export function renderReport({ date: day, catalogSize, ranked, excluded, top, spotlights }: ReportInput): string {
    const out: string[] = [];
    out.push(`# Gap scan — ${day}`, '');
    out.push(
        `Source: public Apify Store API (\`GET /v2/store\`), ${catalogSize.toLocaleString()} unique Actors pulled, grouped into niches by (platform, data type) from titles. ` +
            `${ranked.length} niches with 100+ monthly users passed the guardrails; ${excluded.length} were excluded. Raw data: \`data/store-${day}.json\`.`,
        '',
    );
    out.push('## How to read this', '');
    out.push(
        '- **Score** = demand × supply weakness (0–1) × guardrail fit (1 ok, 0.6 flagged, 0 excluded).',
        `- **Demand** is the share one more entrant could expect: 30-day users and runs divided by (active competitors + 1). **Rivals** counts Actors with ${ACTIVE_MIN_USERS}+ users in 30 days, so a big niche split among many clones ranks low.`,
        '- **Weakness** blends: best meaningful incumbent rating (<4.0★ = weak), demand-weighted rating, 30-day failure/timeout rate, share on rental pricing, and share on Actors not rebuilt in 180+ days (top incumbents only).',
        '- **Flagged** niches need a terms-of-service review before we build. Per the brief, the default is skip until Tucker decides.',
        '- Niche grouping is heuristic. Check the incumbents list before acting on a row.',
        '',
    );

    out.push(`## Top ${top} opportunities`, '');
    out.push('| # | Niche | Users 30d | Rivals | Users/entrant | Runs 30d | Best ★ | Fail rate | Weakness | Fit | Score |', '|---|---|---|---|---|---|---|---|---|---|---|');
    ranked.slice(0, top).forEach((n, i) => {
        out.push(
            `| ${i + 1} | ${esc(n.key)} | ${n.users30d.toLocaleString()} | ${n.competitors} | ${Math.round(n.usersPerEntrant).toLocaleString()} | ${n.runs30d.toLocaleString()} | ${n.bestRating?.toFixed(1) ?? '—'} | ${pct(n.weightedFailRate)} | ${round(n.weakness)} | ${n.fit.verdict} | ${round(n.score)} |`,
        );
    });
    out.push('');

    ranked.slice(0, top).forEach((n, i) => {
        out.push(`### ${i + 1}. ${n.key}`, '');
        out.push(`**Why it's a gap:** ${whyGap(n).join('; ')}.`, '');
        if (n.fit.reasons.length) out.push(`**Guardrail flags:** ${n.fit.reasons.join('; ')}.`, '');
        out.push('| Incumbent | Users 30d | Rating | Fail rate | Price | Last build |', '|---|---|---|---|---|---|');
        n.actors.slice(0, 4).forEach((r) => out.push(incumbentRow(r)));
        out.push('');
    });

    if (spotlights.length) {
        out.push('## Spotlight checks', '');
        for (const s of spotlights) {
            out.push(`### ${s.title}`, '');
            if (s.note) out.push(s.note, '');
            if (!s.niche) {
                out.push('No niche with 100+ monthly users matched.', '');
                continue;
            }
            const rank = ranked.indexOf(s.niche);
            out.push(
                `Niche \`${s.niche.key}\`: ${s.niche.users30d.toLocaleString()} users/30d, ${s.niche.competitors} active rivals, best ★ ${s.niche.bestRating?.toFixed(1) ?? '—'}, fail rate ${pct(s.niche.weightedFailRate)}, rank ${rank >= 0 ? rank + 1 : 'n/a'} of ${ranked.length}. ${whyGap(s.niche).join('; ')}.`,
                '',
            );
            out.push('| Incumbent | Users 30d | Rating | Fail rate | Price | Last build |', '|---|---|---|---|---|---|');
            s.niche.actors.slice(0, 8).forEach((r) => out.push(incumbentRow(r)));
            out.push('');
        }
    }

    out.push('## Largest excluded niches (guardrails)', '');
    out.push('For context only. These are off-limits under the brief.', '');
    out.push('| Niche | Users 30d | Reason |', '|---|---|---|');
    [...excluded]
        .sort((a, b) => b.users30d - a.users30d)
        .slice(0, 15)
        .forEach((n) => out.push(`| ${esc(n.key)} | ${n.users30d.toLocaleString()} | ${n.fit.reasons.join('; ')} |`));
    out.push('');
    return out.join('\n');
}
