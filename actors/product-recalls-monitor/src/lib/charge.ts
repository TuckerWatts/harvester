// Pay-per-event pushing that respects the user's max total charge (ACTOR_MAX_TOTAL_CHARGE_USD).
// Pushes only as many rows as the remaining budget covers, then flags the run as exhausted
// so the caller stops cleanly instead of failing.

import { Actor } from 'apify';

export interface ChargerDeps {
    /** How many more `eventName` events fit in the user's limit. */
    room: (eventName: string) => number;
    push: (items: object[], eventName: string) => Promise<unknown>;
}

const apifyDeps = (): ChargerDeps => {
    const charging = Actor.getChargingManager();
    return {
        room: (e) => charging.calculateMaxEventChargeCountWithinLimit(e),
        push: (items, e) => Actor.pushData(items, e),
    };
};

export class Charger {
    exhausted = false;
    delivered = 0;
    private readonly deps: ChargerDeps;

    constructor(readonly eventName: string, deps?: ChargerDeps) {
        this.deps = deps ?? apifyDeps();
    }

    /** Pushes rows, one `eventName` charge each, while the budget allows. Returns how many were pushed. */
    async push(items: object[]): Promise<number> {
        if (items.length === 0 || this.exhausted) return 0;
        const room = Math.max(0, this.deps.room(this.eventName));
        const batch = items.length > room ? items.slice(0, room) : items;
        if (batch.length > 0) await this.deps.push(batch, this.eventName);
        if (batch.length < items.length) this.exhausted = true;
        this.delivered += batch.length;
        return batch.length;
    }
}
