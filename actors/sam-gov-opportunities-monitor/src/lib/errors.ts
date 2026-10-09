// Expected failures for one target (a URL, ID, or query the user asked for).
// Throw a TargetError and the runner turns it into a free error row instead of failing the run.

/** Reasons every Actor can use. Add Actor-specific ones with `TargetError<'my_reason' | BaseReason>`. */
export type BaseReason =
    | 'invalid_input'
    | 'not_found'
    | 'robots_disallowed'
    | 'blocked'
    | 'rate_limited'
    | 'network_error';

export class TargetError<R extends string = BaseReason> extends Error {
    constructor(public readonly reason: R, message: string) {
        super(message);
        this.name = 'TargetError';
    }
}

export interface ErrorRecord {
    type: 'error';
    target: string;
    reason: string;
    message: string;
}
