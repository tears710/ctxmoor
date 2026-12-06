import type { EffectiveGrantInput, Scope } from "@ctxmoor/core";
import { effectiveGrant, intersectScopes } from "@ctxmoor/core";
import type {
	EffectiveGrantStepKey,
	EffectiveGrantStepState,
	EffectiveGrantStepView,
	EffectiveGrantView,
} from "@ctxmoor/ui/components/effective-grant";

interface GrantLayer {
	key: EffectiveGrantStepKey;
	label: string;
	scopes: Scope[];
	denied: boolean;
}

function isDenied(grant: EffectiveGrantInput["capabilityGrant"]): boolean {
	const expired = grant.expiresAt != null && grant.expiresAt <= Date.now();
	return (
		grant.mode === "deny" ||
		(grant.status !== undefined && grant.status !== "active") ||
		grant.scopes.length === 0 ||
		expired
	);
}

function sameScopes(left: Scope[], right: Scope[]): boolean {
	if (left.length !== right.length) {
		return false;
	}
	const set = new Set(left);
	return right.every((scope) => set.has(scope));
}

/**
 * Runs `packages/core` `effectiveGrant` and expands the result into the layered
 * view the console renders (pack → capability → tool → credential → policy).
 */
export function computeEffectiveGrantView(
	input: EffectiveGrantInput,
): EffectiveGrantView {
	const result = effectiveGrant({ ...input, now: Date.now() });

	const layers: GrantLayer[] = [
		{
			key: "pack",
			label: "场景包",
			scopes: input.packScopes,
			denied: input.packScopes.length === 0,
		},
		{
			key: "capability",
			label: "能力授权",
			scopes: input.capabilityGrant.scopes,
			denied: isDenied(input.capabilityGrant),
		},
	];
	if (input.toolGrant) {
		layers.push({
			key: "tool",
			label: "工具授权",
			scopes: input.toolGrant.scopes,
			denied: isDenied(input.toolGrant),
		});
	}
	if (input.credentialScope !== undefined) {
		layers.push({
			key: "credential",
			label: "凭据 Scope",
			scopes: input.credentialScope,
			denied: input.credentialScope.length === 0,
		});
	}
	layers.push({
		key: "policy",
		label: "动作策略",
		scopes: input.actionPolicy.scopes,
		denied:
			input.actionPolicy.deny === true ||
			input.actionPolicy.scopes.length === 0,
	});

	let previous: Scope[] = [];
	const steps: EffectiveGrantStepView[] = layers.map((layer, index) => {
		let state: EffectiveGrantStepState;
		if (layer.denied) {
			state = "block";
			previous = [];
		} else if (index === 0) {
			previous = layer.scopes;
			state = "pass";
		} else {
			const next = intersectScopes([previous, layer.scopes]);
			if (next.length === 0) {
				state = "block";
			} else {
				state = sameScopes(next, previous) ? "pass" : "narrow";
			}
			previous = next;
		}
		return {
			key: layer.key,
			label: layer.label,
			scopes: layer.scopes,
			state,
		};
	});

	return {
		allowed: result.allowed,
		scopes: result.scopes,
		reasons: result.reasons,
		steps,
	};
}
