import { z } from "zod";
import {
	type ActionInput,
	ActionInputSchema,
	type CapabilityDependencies,
	CapabilityDependenciesSchema,
	EpochMsSchema,
	type Grant,
	type GrantMode,
	GrantSchema,
	type Policy,
	PolicySchema,
	type RiskLevel,
	type Scope,
	type ScopeAction,
	ScopesSchema,
	type ToolGrant,
	ToolGrantSchema,
} from "./schema";

export type EffectiveGrantInput = CapabilityDependencies & {
	packScopes: Scope[];
	capabilityGrant: Grant;
	toolGrant?: ToolGrant;
	credentialScope?: Scope[];
	actionPolicy: Policy;
	now: number;
};

export type EffectiveGrant = {
	allowed: boolean;
	scopes: Scope[];
	reasons: string[];
};

const EffectiveGrantInputSchema = CapabilityDependenciesSchema.extend({
	packScopes: ScopesSchema,
	capabilityGrant: GrantSchema,
	toolGrant: z.unknown().optional(),
	credentialScope: z.unknown().optional(),
	actionPolicy: PolicySchema,
	now: EpochMsSchema,
});

const modeActions: Record<GrantMode, ScopeAction[]> = {
	allow: ["read", "draft", "request", "write", "delete", "send"],
	readonly: ["read"],
	draft: ["read", "draft", "request"],
	deny: [],
};

function intersectIds(left: string[], right: string[]): string[] {
	if (left.includes("*"))
		return right.includes("*") ? ["*"] : [...new Set(right)];
	if (right.includes("*")) return [...new Set(left)];
	return [...new Set(left.filter((id) => right.includes(id)))];
}

function intersectScope(left: Scope, right: Scope): Scope | undefined {
	const resourceType =
		left.resourceType === "*"
			? right.resourceType
			: right.resourceType === "*" || left.resourceType === right.resourceType
				? left.resourceType
				: undefined;
	if (resourceType === undefined) return undefined;

	const resourceIds = intersectIds(left.resourceIds, right.resourceIds);
	const actions = [
		...new Set(left.actions.filter((action) => right.actions.includes(action))),
	];
	const from = Math.max(
		left.from ?? Number.NEGATIVE_INFINITY,
		right.from ?? Number.NEGATIVE_INFINITY,
	);
	const to = Math.min(
		left.to ?? Number.POSITIVE_INFINITY,
		right.to ?? Number.POSITIVE_INFINITY,
	);
	if (resourceIds.length === 0 || actions.length === 0 || from >= to)
		return undefined;

	return {
		resourceType,
		resourceIds,
		actions,
		...(from === Number.NEGATIVE_INFINITY ? {} : { from }),
		...(to === Number.POSITIVE_INFINITY ? {} : { to }),
	};
}

function intersectScopes(left: Scope[], right: Scope[]): Scope[] {
	return left.flatMap((scope) =>
		right.flatMap((other) => {
			const intersection = intersectScope(scope, other);
			return intersection ? [intersection] : [];
		}),
	);
}

function constrainActions(
	scopes: Scope[],
	allowedActions: ScopeAction[],
): Scope[] {
	return scopes.flatMap((scope) => {
		const actions = [
			...new Set(
				scope.actions.filter((action) => allowedActions.includes(action)),
			),
		];
		return actions.length ? [{ ...scope, actions }] : [];
	});
}

function grantReasons(grant: ToolGrant, prefix: string, now: number): string[] {
	const reasons: string[] = [];
	if (grant.status === "revoked") reasons.push(`${prefix}_revoked`);
	if (grant.expiresAt <= now) reasons.push(`${prefix}_expired`);
	if (grant.mode === "deny") reasons.push(`${prefix}_denied`);
	if (grant.scopes.length === 0) reasons.push(`${prefix}_empty_scopes`);
	return reasons;
}

export function effectiveGrant(input: EffectiveGrantInput): EffectiveGrant {
	const parsed = EffectiveGrantInputSchema.safeParse(input);
	if (!parsed.success)
		return { allowed: false, scopes: [], reasons: ["invalid_input"] };

	const {
		packScopes,
		capabilityGrant,
		toolRequired,
		credentialRequired,
		actionPolicy,
		now,
	} = parsed.data;
	const reasons = grantReasons(capabilityGrant, "capability", now);
	if (packScopes.length === 0) reasons.push("pack_empty_scopes");
	if (actionPolicy.allowedActions.length === 0)
		reasons.push("policy_empty_actions");

	let toolGrant: ToolGrant | undefined;
	if (toolRequired) {
		if (input.toolGrant === undefined) {
			reasons.push("missing_tool_grant");
		} else {
			const tool = ToolGrantSchema.safeParse(input.toolGrant);
			if (!tool.success) reasons.push("invalid_tool_grant");
			else {
				toolGrant = tool.data;
				reasons.push(...grantReasons(toolGrant, "tool", now));
			}
		}
	}

	let credentialScope: Scope[] | undefined;
	if (credentialRequired) {
		if (input.credentialScope === undefined) {
			reasons.push("missing_credential_scope");
		} else {
			const credential = ScopesSchema.safeParse(input.credentialScope);
			if (!credential.success) reasons.push("invalid_credential_scope");
			else {
				credentialScope = credential.data;
				if (credentialScope.length === 0)
					reasons.push("credential_empty_scopes");
			}
		}
	}

	if (reasons.length) return { allowed: false, scopes: [], reasons };

	let scopes = intersectScopes(
		packScopes,
		constrainActions(capabilityGrant.scopes, modeActions[capabilityGrant.mode]),
	);
	if (toolGrant) {
		scopes = intersectScopes(
			scopes,
			constrainActions(toolGrant.scopes, modeActions[toolGrant.mode]),
		);
	}
	if (credentialScope) scopes = intersectScopes(scopes, credentialScope);
	scopes = constrainActions(scopes, actionPolicy.allowedActions);

	return scopes.length
		? { allowed: true, scopes, reasons: [] }
		: { allowed: false, scopes: [], reasons: ["empty_intersection"] };
}

function coversInterval(scopes: Scope[], child: Scope): boolean {
	const intervals = scopes
		.map((scope) => ({
			from: scope.from ?? Number.NEGATIVE_INFINITY,
			to: scope.to ?? Number.POSITIVE_INFINITY,
		}))
		.sort((left, right) =>
			left.from === right.from ? 0 : left.from < right.from ? -1 : 1,
		);
	let coveredTo = child.from ?? Number.NEGATIVE_INFINITY;
	const requiredTo = child.to ?? Number.POSITIVE_INFINITY;
	for (const interval of intervals) {
		if (interval.to <= coveredTo) continue;
		if (interval.from > coveredTo) return false;
		coveredTo = interval.to;
		if (coveredTo >= requiredTo) return true;
	}
	return false;
}

export function narrowScopes(parent: Scope[], child: Scope[]): Scope[] {
	const parents = ScopesSchema.parse(parent);
	const children = ScopesSchema.parse(child);
	for (const scope of children) {
		const ids = scope.resourceIds.includes("*") ? ["*"] : scope.resourceIds;
		for (const id of ids) {
			for (const action of scope.actions) {
				const candidates = parents.filter(
					(candidate) =>
						(candidate.resourceType === "*" ||
							candidate.resourceType === scope.resourceType) &&
						(candidate.resourceIds.includes("*") ||
							candidate.resourceIds.includes(id)) &&
						candidate.actions.includes(action),
				);
				if (!coversInterval(candidates, scope)) {
					throw new Error("Child scopes exceed parent authorization");
				}
			}
		}
	}
	return children;
}

export function classifyAction(input: ActionInput): RiskLevel {
	const action = ActionInputSchema.parse(input);
	if (action.external || action.sensitive || !action.reversible) return "g3";
	return action.systemWrite ? "g2" : "g1";
}
