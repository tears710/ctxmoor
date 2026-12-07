import {
	type ActionStatus,
	classifyAction,
	type RiskLevel,
	redact,
} from "@ctxmoor/core";
import { desc, eq } from "drizzle-orm";
import type { DaemonDatabase } from "../db/client";
import { parseObject } from "../db/json";
import { actionRequests } from "../db/schema";
import { ContextError } from "./errors";
import { newId } from "./ids";

type ActionRow = typeof actionRequests.$inferSelect;

export interface ActionFacts {
	targetScope?: "internal" | "system" | "external";
	writesSystem?: boolean;
	reversible?: boolean;
	externallyVisible?: boolean;
	sensitive?: boolean;
}

export interface ActionRequestInput extends ActionFacts {
	agentId: string;
	actionType: string;
	target?: string | null;
	payload?: Record<string, unknown>;
	reason?: string;
	/**
	 * "auto" lets policy decide (G1/G2 approved, G3 pending);
	 * "always" keeps every request pending for an owner (capability requests).
	 */
	approval: "auto" | "always";
}

export interface ActionRequestDto {
	id: string;
	agentId: string;
	actionType: string;
	target: string | null;
	payload: Record<string, unknown>;
	riskLevel: RiskLevel;
	status: ActionRow["status"];
	decidedBy: string | null;
	decidedAt: number | null;
	receipt: Record<string, unknown> | null;
	executedAt: number | null;
	executionError: string | null;
	createdAt: number;
}

const SENSITIVE_RE =
	/credential|secret|token|password|api[_-]?key|凭据|密钥|密码/i;
const EXTERNAL_RE =
	/send|publish|post|email|mail|message|upload|share|transfer|pay|webhook|发信|发送|发布|外发|推送|转账/i;
const WRITE_RE =
	/write|create|update|delete|remove|drop|set|move|rename|grant|revoke|写|创建|更新|删除|授权|撤销/i;
const IRREVERSIBLE_RE =
	/delete|remove|drop|send|publish|pay|transfer|revoke|删除|发送|发布|转账|撤销/i;

export interface ResolvedActionFacts {
	targetScope?: ActionFacts["targetScope"];
	writesSystem: boolean;
	reversible?: boolean;
	externallyVisible: boolean;
	sensitive: boolean;
}

/**
 * Risk facts come from the action itself, not the agent's claim. Agent-supplied
 * booleans can only escalate: a "delete" or "send" stays G3 even when the caller
 * passes `reversible: true` (spec §6.1, G3 needs a human).
 */
export function resolveActionFacts(
	actionType: string,
	target: string | null,
	facts: ActionFacts = {},
): ResolvedActionFacts {
	const haystack = `${actionType} ${target ?? ""}`.toLowerCase();
	return {
		targetScope: facts.targetScope,
		writesSystem: facts.writesSystem === true || WRITE_RE.test(haystack),
		reversible: IRREVERSIBLE_RE.test(haystack) ? false : facts.reversible,
		externallyVisible:
			facts.externallyVisible === true || EXTERNAL_RE.test(haystack),
		sensitive: facts.sensitive === true || SENSITIVE_RE.test(haystack),
	};
}

export function classifyRequest(
	actionType: string,
	target: string | null,
	facts: ActionFacts = {},
): RiskLevel {
	return classifyAction({
		actionType,
		...resolveActionFacts(actionType, target, facts),
	});
}

const REDACT_STRING_DEPTH = 6;

/** Keeps payload JSON valid while stripping secrets before they hit SQLite. */
function redactDeep(value: unknown, depth = 0): unknown {
	if (depth > REDACT_STRING_DEPTH) {
		return null;
	}
	if (typeof value === "string") {
		return redact(value);
	}
	if (Array.isArray(value)) {
		return value.map((item) => redactDeep(item, depth + 1));
	}
	if (value !== null && typeof value === "object") {
		const output: Record<string, unknown> = {};
		for (const [key, item] of Object.entries(value)) {
			output[redact(key)] = redactDeep(item, depth + 1);
		}
		return output;
	}
	return value;
}

export function createActionRequest(
	db: DaemonDatabase,
	input: ActionRequestInput,
	now: () => number = Date.now,
): ActionRequestDto {
	const at = now();
	const riskLevel = classifyRequest(
		input.actionType,
		input.target ?? null,
		input,
	);
	const status =
		riskLevel === "g3" || input.approval === "always" ? "pending" : "approved";
	const row: ActionRow = {
		id: newId("action", at),
		agentId: input.agentId,
		actionType: input.actionType,
		target: input.target ?? null,
		payloadJson: JSON.stringify(
			redactDeep({ ...(input.payload ?? {}), reason: input.reason ?? null }),
		),
		riskLevel,
		status,
		decidedBy: null,
		decidedAt: null,
		receiptJson: null,
		executedAt: null,
		executionError: null,
		createdAt: at,
		updatedAt: at,
	};
	db.insert(actionRequests).values(row).run();
	return toActionDto(row);
}

export interface ActionListFilter {
	status?: ActionStatus;
	agentId?: string;
	limit?: number;
}

/** Owner-side queue: newest first, optionally narrowed by status or agent. */
export function listActionRequests(
	db: DaemonDatabase,
	filter: ActionListFilter = {},
): ActionRequestDto[] {
	const rows = db
		.select()
		.from(actionRequests)
		.orderBy(desc(actionRequests.createdAt))
		.all()
		.filter(
			(row) =>
				(filter.status === undefined || row.status === filter.status) &&
				(filter.agentId === undefined || row.agentId === filter.agentId),
		)
		.slice(0, filter.limit ?? 100);
	return rows.map(toActionDto);
}

/**
 * Owner decision on a pending request. Only `pending` requests can be decided,
 * so approval cannot resurrect a cancelled or finished action.
 */
export function decideActionRequest(
	db: DaemonDatabase,
	requestId: string,
	decision: "approved" | "denied",
	decidedBy: string,
	now: () => number = Date.now,
): ActionRequestDto {
	const row = db
		.select()
		.from(actionRequests)
		.where(eq(actionRequests.id, requestId))
		.get();
	if (!row) {
		throw new ContextError(
			"NOT_FOUND",
			`action request not found: ${requestId}`,
		);
	}
	if (row.status !== "pending") {
		throw new ContextError(
			"INVALID_STATE",
			`action request is ${row.status}; only pending requests can be decided`,
		);
	}
	const at = now();
	db.update(actionRequests)
		.set({ status: decision, decidedBy, decidedAt: at, updatedAt: at })
		.where(eq(actionRequests.id, requestId))
		.run();
	return toActionDto({
		...row,
		status: decision,
		decidedBy,
		decidedAt: at,
		updatedAt: at,
	});
}

export function getActionRequest(
	db: DaemonDatabase,
	agentId: string,
	requestId: string,
): ActionRequestDto {
	const row = db
		.select()
		.from(actionRequests)
		.where(eq(actionRequests.id, requestId))
		.get();
	// Another agent's request is indistinguishable from a missing one.
	if (!row || row.agentId !== agentId) {
		throw new ContextError(
			"NOT_FOUND",
			`action request not found: ${requestId}`,
		);
	}
	return toActionDto(row);
}

export function toActionDto(row: ActionRow): ActionRequestDto {
	return {
		id: row.id,
		agentId: row.agentId,
		actionType: row.actionType,
		target: row.target,
		payload: parseObject(row.payloadJson),
		riskLevel: row.riskLevel,
		status: row.status,
		decidedBy: row.decidedBy,
		decidedAt: row.decidedAt,
		receipt: row.receiptJson ? parseObject(row.receiptJson) : null,
		executedAt: row.executedAt,
		executionError: row.executionError,
		createdAt: row.createdAt,
	};
}
