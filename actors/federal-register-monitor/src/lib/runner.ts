// Runs one handler per target with bounded concurrency. Expected failures (TargetError) become
// free error rows; the run keeps going. When the charger's budget runs out, remaining targets are
// skipped and the run still ends with a success status and a clear message.

import { Actor, log } from 'apify';
import type { Charger } from './charge.js';
import { TargetError, type ErrorRecord } from './errors.js';

export interface TargetSummary {
    target: string;
    status: 'ok' | 'error' | 'skipped_budget' | (string & {});
    results: number;
    message?: string;
}

export interface RunOptions {
    charger: Charger;
    concurrency?: number;
    /** Handles one target: push its rows through `charger`, return a summary. Throw TargetError for expected failures. */
    handle: (target: string) => Promise<TargetSummary>;
}

export async function runTargets(targets: string[], { charger, concurrency = 3, handle }: RunOptions): Promise<TargetSummary[]> {
    const summaries: TargetSummary[] = [];
    const queue = [...targets];
    const runOne = async (target: string) => {
        if (charger.exhausted) {
            summaries.push({ target, status: 'skipped_budget', results: 0 });
            return;
        }
        try {
            const s = await handle(target);
            summaries.push(s);
            log.info(`${s.target}: ${s.status}, ${s.results} results.${s.message ? ` ${s.message}` : ''}`);
        } catch (err) {
            if (!(err instanceof TargetError)) throw err;
            log.warning(`${target}: ${err.message}`);
            summaries.push({ target, status: 'error', results: 0, message: err.message });
            // Error rows are free: they tell agents and users why a target has no data.
            const row: ErrorRecord = { type: 'error', target, reason: err.reason, message: err.message };
            await Actor.pushData(row);
        }
        await Actor.setStatusMessage(`Processed ${summaries.length}/${targets.length}.`);
    };
    await Promise.all(
        Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
            for (let t = queue.shift(); t !== undefined; t = queue.shift()) await runOne(t);
        }),
    );
    return summaries;
}

/** Saves the run summary to OUTPUT and exits with a one-line status message. `noun` is the plural result name. */
export async function finish(summaries: TargetSummary[], charger: Charger, noun: string, extra: Record<string, unknown> = {}): Promise<void> {
    const failed = summaries.filter((s) => s.status === 'error').length;
    const skipped = summaries.filter((s) => s.status === 'skipped_budget').length;
    await Actor.setValue('OUTPUT', { totalResults: charger.delivered, budgetExhausted: charger.exhausted, ...extra, targets: summaries });
    const parts = [`${charger.delivered} ${noun} from ${summaries.length - failed - skipped} of ${summaries.length} inputs`];
    if (failed) parts.push(`${failed} could not be read (see error rows)`);
    if (charger.exhausted) parts.push('stopped early: reached your max charge per run; raise it to get the rest');
    await Actor.exit(parts.join('; ') + '.');
}
