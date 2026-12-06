import type { GrantMode, GrantStatus, RiskLevel, Scope } from "./schema";

/**
 * Structural grant shape accepted by the pure policy functions. Mirrors the
 * `agent_grants` / `tool_grants` rows from spec §5 without depending on zod.
 */
export interface GrantSnapshot {
	mode: GrantMode;
	scopes: Scope[];
	expiresAt?: number | null;
	status?: GrantStatus;
}

/** Policy-level allow list. An empty list is deny-all (spec §6.1). */
export interface ActionPolicy {
	scopes: Scope[];
	deny?: boolean;
}

export interface EffectiveGrantInput {
	packScopes: Scope[];
	capabilityGrant: GrantSnapshot;
	toolGrant?: GrantSnapshot;
	/** Present for credential-backed capabilities; an empty list denies. */
	credentialScope?: Scope[];
	actionPolicy: ActionPolicy;
	/** Injectable clock so tests stay deterministic. */
	now?: number;
}

export interface EffectiveGrant {
	allowed: boolean;
	scopes: Scope[];
	reasons: string[];
}

export type ActionTargetScope = "internal" | "system" | "external";

export interface ActionInput {
	actionType: string;
	targetScope?: ActionTargetScope;
	writesSystem?: boolean;
	reversible?: boolean;
	externallyVisible?: boolean;
	sensitive?: boolean;
}

function covers(parent: Scope, child: Scope): boolean {
	return child === parent || child.startsWith(`${parent}:`);
}

/** Public form of the hierarchy test; `parent` grants everything under it. */
export function coverScope(parent: Scope, child: Scope): boolean {
	return covers(parent, child);
}

/**
 * Row/object level visibility for entities and documents. An untagged object
 * is visible to every reader; a tagged object needs at least one matching
 * grant scope (labels are alternative access categories, not cumulative).
 */
export function scopeVisible(allowed: Scope[], objectScopes: Scope[]): boolean {
	if (objectScopes.length === 0) {
		return true;
	}
	return objectScopes.some((required) =>
		allowed.some((grant) => covers(grant, required)),
	);
}

const MODE_RANK: Record<GrantMode, number> = {
	deny: 0,
	readonly: 1,
	draft: 2,
	allow: 3,
};

/** Most permissive mode when several grants back one capability. */
export function resolveMode(modes: GrantMode[]): GrantMode {
	return modes.reduce<GrantMode>(
		(best, mode) => (MODE_RANK[mode] > MODE_RANK[best] ? mode : best),
		"deny",
	);
}

/**
 * Maps grant mode onto action risk. `readonly` never writes; `draft` lets only
 * G1 internal reversible actions through without human approval.
 */
export function modeAllowsAction(mode: GrantMode, risk: RiskLevel): boolean {
	if (mode === "allow") {
		return true;
	}
	if (mode === "draft") {
		return risk === "g1";
	}
	return false;
}

function unique(scopes: Scope[]): Scope[] {
	return [...new Set(scopes)];
}

function intersectPair(a: Scope, b: Scope): Scope[] {
	if (covers(a, b)) {
		return [b];
	}
	if (covers(b, a)) {
		return [a];
	}
	return [];
}

/**
 * Intersects hierarchical scope sets, keeping the narrowest scope of each
 * matching pair (`mcp:github` ∩ `mcp:github:read` → `mcp:github:read`).
 */
export function intersectScopes(sets: Scope[][]): Scope[] {
	const [first, ...rest] = sets;
	if (!first) {
		return [];
	}
	let acc = unique(first);
	for (const set of rest) {
		const next: Scope[] = [];
		for (const parent of acc) {
			for (const child of set) {
				next.push(...intersectPair(parent, child));
			}
		}
		acc = unique(next);
		if (acc.length === 0) {
			return [];
		}
	}
	return acc;
}

/**
 * Validates that every child scope is covered by the parent set and returns the
 * narrowed copy. Throws when the child would widen the parent (spec §5).
 */
export function narrowScopes(parent: Scope[], child: Scope[]): Scope[] {
	const offending = child.filter(
		(candidate) => !parent.some((p) => covers(p, candidate)),
	);
	if (offending.length > 0) {
		throw new Error(
			`scope exceeds parent: ${offending.map((s) => `"${s}"`).join(", ")}`,
		);
	}
	return unique(child);
}

function collectReasons(input: EffectiveGrantInput, now: number): string[] {
	const reasons: string[] = [];
	const grant = input.capabilityGrant;

	if (!input.packScopes.length) {
		reasons.push("pack_scopes_empty");
	}
	if (grant.status && grant.status !== "active") {
		reasons.push(`grant_status_${grant.status}`);
	}
	if (grant.mode === "deny") {
		reasons.push("grant_mode_deny");
	}
	if (!grant.scopes.length) {
		reasons.push("grant_scopes_empty");
	}
	if (grant.expiresAt != null && grant.expiresAt <= now) {
		reasons.push("grant_expired");
	}

	const tool = input.toolGrant;
	if (tool) {
		if (tool.status && tool.status !== "active") {
			reasons.push(`tool_grant_status_${tool.status}`);
		}
		if (tool.mode === "deny") {
			reasons.push("tool_grant_mode_deny");
		}
		if (!tool.scopes.length) {
			reasons.push("tool_grant_scopes_empty");
		}
		if (tool.expiresAt != null && tool.expiresAt <= now) {
			reasons.push("tool_grant_expired");
		}
		try {
			narrowScopes(grant.scopes, tool.scopes);
		} catch {
			reasons.push("tool_grant_exceeds_parent");
		}
	}

	if (
		input.credentialScope !== undefined &&
		input.credentialScope.length === 0
	) {
		reasons.push("credential_scopes_empty");
	}
	if (input.actionPolicy.deny) {
		reasons.push("policy_denied");
	}
	if (!input.actionPolicy.scopes.length) {
		reasons.push("policy_scopes_empty");
	}

	return reasons;
}

/**
 * Effective permission = intersection of pack scopes, capability grant, tool
 * grant, credential scopes and action policy. Any empty step denies.
 */
export function effectiveGrant(input: EffectiveGrantInput): EffectiveGrant {
	const now = input.now ?? Date.now();
	const reasons = collectReasons(input, now);
	if (reasons.length > 0) {
		return { allowed: false, scopes: [], reasons };
	}

	const sets: Scope[][] = [input.packScopes, input.capabilityGrant.scopes];
	if (input.toolGrant) {
		sets.push(input.toolGrant.scopes);
	}
	if (input.credentialScope) {
		sets.push(input.credentialScope);
	}
	sets.push(input.actionPolicy.scopes);

	const scopes = intersectScopes(sets);
	if (scopes.length === 0) {
		return { allowed: false, scopes: [], reasons: ["no_scope_intersection"] };
	}
	return { allowed: true, scopes, reasons: [] };
}

/**
 * G1 internal reversible / G2 system write that can roll back / G3 externally
 * visible, irreversible or sensitive. Agents cannot downgrade the result.
 */
export function classifyAction(action: ActionInput): RiskLevel {
	if (
		action.sensitive === true ||
		action.externallyVisible === true ||
		action.targetScope === "external" ||
		action.reversible === false
	) {
		return "g3";
	}
	if (action.writesSystem === true || action.targetScope === "system") {
		return "g2";
	}
	return "g1";
}
