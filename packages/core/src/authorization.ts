import type { GrantMode, Scope } from "./schema";

/** Four-state authorization matrix cell (spec §10). */
export type MatrixState = "allow" | "readonly" | "draft" | "none";

/**
 * Maps a stored grant to the matrix cell state. Missing, denied or expired
 * grants collapse to `none` (未授权); agents can never widen this result.
 */
export function toMatrixState(
	mode: GrantMode | null | undefined,
	expired = false,
): MatrixState {
	if (!mode || expired || mode === "deny") {
		return "none";
	}
	return mode;
}

export interface ScopeDiff {
	/** Proposed scopes not present verbatim in the current set. */
	added: Scope[];
	/** Current scopes missing from the proposed set. */
	removed: Scope[];
	/** Proposed scopes not covered by any current scope (privilege escalation). */
	widened: Scope[];
	/** Scopes present on both sides. */
	unchanged: Scope[];
}

function covers(parent: Scope, child: Scope): boolean {
	return child === parent || child.startsWith(`${parent}:`);
}

/**
 * Compares a current grant scope set against a proposed one for the minimal
 * authorization diff shown during onboarding (spec §6.2 `grants.diff`).
 */
export function diffScopes(current: Scope[], proposed: Scope[]): ScopeDiff {
	const widened = proposed.filter(
		(scope) => !current.some((parent) => covers(parent, scope)),
	);
	return {
		added: proposed.filter((scope) => !current.includes(scope)),
		removed: current.filter((scope) => !proposed.includes(scope)),
		widened,
		unchanged: proposed.filter((scope) => current.includes(scope)),
	};
}
