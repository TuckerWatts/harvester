import type { StoreItem } from './store.js';
import { nicheOf } from './niche.js';
import { assessFit, type Fit } from './guardrails.js';

export interface ActorRow {
    id: string;
    slug: string; // username/name
    title: string;
    url: string;
    niche: string;
    platform: string;
    dataType: string;
    categories: string[];
    users30d: number;
    usersTotal: number;
    runs30d: number;
    failRate: number | null; // (FAILED + TIMED-OUT) / TOTAL over 30 days
    rating: number | null;
    reviews: number;
    pricingModel: string;
    price: string; // human-readable
    lastRunAt: string | null;
    lastBuildAt?: string | null; // filled in for shortlisted incumbents
    text: string;
}

export interface Niche {
    key: string;
    platform: string;
    dataType: string;
    actors: ActorRow[]; // sorted by users30d desc
    users30d: number;
    runs30d: number;
    competitors: number; // Actors with ACTIVE_MIN_USERS+ monthly users
    usersPerEntrant: number; // users30d / (competitors + 1): an equal share for one more entrant
    bestRating: number | null;
    weightedFailRate: number;
    rentalShare: number;
    staleShare: number | null;
    fit: Fit;
    components: Record<string, number>;
    weakness: number;
    score: number;
}

const MIN_REVIEWS = 3;
const MIN_NICHE_USERS = 100;
const STALE_DAYS = 180;
// Any Actor with monthly users takes a share; clones with zero users do not.
export const ACTIVE_MIN_USERS = 1;

export function primaryPrice(item: StoreItem): { model: string; label: string } {
    const info = item.currentPricingInfo;
    const model = info?.pricingModel ?? 'UNKNOWN';
    if (model === 'FLAT_PRICE_PER_MONTH') return { model: 'RENTAL', label: `$${info?.pricePerUnitUsd ?? '?'}/mo rental` };
    if (model === 'PAY_PER_EVENT') {
        const events = Object.values(info?.pricingPerEvent?.actorChargeEvents ?? {});
        const primary = events.find((e) => e.isPrimaryEvent) ?? events[0];
        const usd = primary?.eventTieredPricingUsd?.FREE?.tieredEventPriceUsd ?? primary?.eventPriceUsd;
        if (usd == null) return { model: 'PPE', label: 'PPE' };
        return { model: 'PPE', label: `$${round(usd * 1000, 2)}/1k ${primary?.eventTitle ?? 'events'}`.trim() };
    }
    if (model === 'FREE') return { model: 'FREE', label: 'free' };
    return { model, label: model };
}

export function toRow(item: StoreItem): ActorRow {
    const s = item.stats ?? {};
    const r = s.publicActorRunStats30Days ?? {};
    const total = r.TOTAL ?? 0;
    const { platform, dataType, key } = nicheOf(item.title, item.name);
    const { model, label } = primaryPrice(item);
    return {
        id: item.id,
        slug: `${item.username}/${item.name}`,
        title: item.title,
        url: item.url ?? `https://apify.com/${item.username}/${item.name}`,
        niche: key,
        platform,
        dataType,
        categories: item.categories ?? [],
        users30d: s.totalUsers30Days ?? 0,
        usersTotal: s.totalUsers ?? 0,
        runs30d: total,
        failRate: total >= 20 ? ((r.FAILED ?? 0) + (r['TIMED-OUT'] ?? 0)) / total : null,
        rating: (s.actorReviewCount ?? 0) >= MIN_REVIEWS ? (s.actorReviewRating ?? null) : null,
        reviews: s.actorReviewCount ?? 0,
        pricingModel: model,
        price: label,
        lastRunAt: s.lastRunStartedAt ?? null,
        text: `${item.title} ${item.description ?? ''}`,
    };
}

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
export const round = (x: number, d = 2) => Math.round(x * 10 ** d) / 10 ** d;

export function groupNiches(rows: ActorRow[]): Niche[] {
    const map = new Map<string, ActorRow[]>();
    for (const r of rows) map.set(r.niche, [...(map.get(r.niche) ?? []), r]);
    const niches: Niche[] = [];
    for (const [key, actors] of map) {
        const users30d = actors.reduce((a, r) => a + r.users30d, 0);
        if (users30d < MIN_NICHE_USERS) continue;
        actors.sort((a, b) => b.users30d - a.users30d);
        niches.push(scoreNiche(key, actors));
    }
    return niches.sort((a, b) => b.score - a.score);
}

/**
 * Demand × supply weakness × guardrail fit. Demand is what one more entrant could expect at an equal
 * share (users and runs divided by active competitors + 1), so a big niche split 30 ways ranks below a
 * smaller one with two incumbents.
 * Weakness is 0..1 and blends: the best meaningful incumbent's rating (the brief's "< 4.0" test),
 * demand-weighted rating across the niche, demand-weighted failure rate, share of demand on rental
 * pricing (orphaned after Oct 1, 2026), and staleness of the top incumbents' builds (when known).
 */
export function scoreNiche(key: string, actors: ActorRow[], now = Date.now()): Niche {
    const first = actors[0]!;
    const users30d = actors.reduce((a, r) => a + r.users30d, 0);
    const runs30d = actors.reduce((a, r) => a + r.runs30d, 0);
    const w = (r: ActorRow) => r.users30d / Math.max(1, users30d);

    // "Meaningful" incumbents hold at least 5% of the niche's monthly users.
    const meaningful = actors.filter((r) => w(r) >= 0.05);
    const rated = meaningful.filter((r) => r.rating != null);
    const bestRating = rated.length ? Math.max(...rated.map((r) => r.rating!)) : null;

    const ratingWeakOf = (r: ActorRow) => (r.rating == null ? 0.35 : clamp01((4.6 - r.rating) / 1.6));
    const weightedRatingWeak = actors.reduce((a, r) => a + w(r) * ratingWeakOf(r), 0);

    const withRuns = actors.filter((r) => r.failRate != null);
    const runsKnown = withRuns.reduce((a, r) => a + r.runs30d, 0);
    const weightedFailRate = runsKnown ? withRuns.reduce((a, r) => a + r.failRate! * r.runs30d, 0) / runsKnown : 0;

    const rentalShare = actors.filter((r) => r.pricingModel === 'RENTAL').reduce((a, r) => a + w(r), 0);

    const withBuild = meaningful.filter((r) => r.lastBuildAt !== undefined);
    const staleShare = withBuild.length
        ? withBuild.filter((r) => !r.lastBuildAt || now - Date.parse(r.lastBuildAt) > STALE_DAYS * 864e5).reduce((a, r) => a + w(r), 0) /
          withBuild.reduce((a, r) => a + w(r), 0)
        : null;

    const components = {
        bestRatingWeak: bestRating == null ? 0.35 : clamp01((4.3 - bestRating) / 1.3),
        ratingWeak: weightedRatingWeak,
        failWeak: clamp01(weightedFailRate / 0.25),
        rental: rentalShare,
        stale: staleShare ?? 0,
    };
    const leader = first;
    // A dominant leader that is well rated, official, or free is hard to take users from.
    const strongLeader =
        w(leader) >= 0.3 && ((leader.rating ?? 0) >= 4.5 || leader.slug.startsWith('apify/') || leader.pricingModel === 'FREE');
    const weakness =
        (strongLeader ? 0.5 : 1) *
        (0.3 * components.bestRatingWeak + 0.2 * components.ratingWeak + 0.25 * components.failWeak + 0.15 * components.rental + 0.1 * components.stale);

    const fit = assessFit(first.platform, first.dataType, actors.map((r) => ({ text: r.text, share: w(r) })), weightedFailRate);
    const fitMultiplier = fit.verdict === 'exclude' ? 0 : fit.verdict === 'flag' ? 0.6 : 1;
    const competitors = actors.filter((r) => r.users30d >= ACTIVE_MIN_USERS).length;
    const usersPerEntrant = users30d / (competitors + 1);
    // Squared log so a 10x bigger share matters more than a small weakness difference.
    const demand = Math.log10(1 + usersPerEntrant) ** 2 + 0.5 * Math.log10(1 + runs30d / (competitors + 1));
    return {
        key,
        platform: first.platform,
        dataType: first.dataType,
        actors,
        users30d,
        runs30d,
        competitors,
        usersPerEntrant,
        bestRating,
        weightedFailRate,
        rentalShare,
        staleShare,
        fit,
        components,
        weakness,
        score: demand * weakness * fitMultiplier,
    };
}

export function whyGap(n: Niche): string[] {
    const why: string[] = [];
    if (n.bestRating == null) why.push('no meaningful incumbent has 3+ reviews');
    else if (n.bestRating < 4) why.push(`best meaningful incumbent is rated ${n.bestRating.toFixed(1)}★ (< 4.0)`);
    if (n.weightedFailRate >= 0.08) why.push(`${Math.round(n.weightedFailRate * 100)}% of 30-day runs fail or time out`);
    if (n.rentalShare >= 0.2) why.push(`${Math.round(n.rentalShare * 100)}% of users are on rental Actors (rental retires Oct 1, 2026)`);
    if (n.staleShare != null && n.staleShare >= 0.3) why.push(`${Math.round(n.staleShare * 100)}% of demand sits on Actors not rebuilt in ${STALE_DAYS}+ days`);
    const leader = n.actors[0]!;
    const leaderShare = leader.users30d / Math.max(1, n.users30d);
    if (leaderShare < 0.35 && n.actors.length >= 3) why.push(`fragmented: leader holds only ${Math.round(leaderShare * 100)}% of users`);
    if (!why.length) why.push('moderate weakness across several signals');
    if (n.competitors >= 10) why.push(`caution: crowded, ${n.competitors} active competitors (${ACTIVE_MIN_USERS}+ users/30d)`);
    if (n.competitors <= 1 && n.actors.length <= 2) why.push('caution: a single Actor, so this "niche" may just be its unusual name; check what it actually does');
    if (leaderShare >= 0.3 && leader.slug.startsWith('apify/')) why.push('caution: leader is an official Apify Actor');
    else if (leaderShare >= 0.3 && leader.pricingModel === 'FREE') why.push('caution: leader is free');
    else if (leaderShare >= 0.3 && (leader.rating ?? 0) >= 4.5) why.push(`caution: leader is rated ${leader.rating!.toFixed(1)}★`);
    return why;
}
