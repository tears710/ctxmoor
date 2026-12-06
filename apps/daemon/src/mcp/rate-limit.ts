export const MCP_DEFAULT_RATE_LIMIT_PER_MINUTE = 60;

export interface RateLimiterOptions {
	limit: number;
	windowMs?: number;
	now?: () => number;
}

interface WindowState {
	windowStart: number;
	count: number;
}

/**
 * Per-agent fixed-window limiter (spec §7.1: 60 req/min, configurable). State is
 * in-memory on purpose: the daemon is a single loopback process, and a restart
 * resetting the window is acceptable for a local gateway.
 */
export class AgentRateLimiter {
	private readonly limit: number;
	private readonly windowMs: number;
	private readonly now: () => number;
	private readonly windows = new Map<string, WindowState>();

	constructor(options: RateLimiterOptions) {
		if (!Number.isInteger(options.limit) || options.limit < 1) {
			throw new Error("rate limit must be a positive integer");
		}
		this.limit = options.limit;
		this.windowMs = options.windowMs ?? 60_000;
		this.now = options.now ?? Date.now;
	}

	/** Consumes one slot; false means the caller is over the limit. */
	take(agentId: string): boolean {
		const at = this.now();
		const state = this.windows.get(agentId);
		if (!state || at - state.windowStart >= this.windowMs) {
			this.windows.set(agentId, { windowStart: at, count: 1 });
			return true;
		}
		if (state.count >= this.limit) {
			return false;
		}
		state.count += 1;
		return true;
	}

	reset(agentId?: string): void {
		if (agentId === undefined) {
			this.windows.clear();
			return;
		}
		this.windows.delete(agentId);
	}
}
