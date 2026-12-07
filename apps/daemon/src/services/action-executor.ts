import { createHash, randomBytes } from "node:crypto";
import { mkdir, realpath, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import {
	basename,
	dirname,
	isAbsolute,
	join,
	relative,
	resolve,
	sep,
} from "node:path";
import { eq } from "drizzle-orm";
import type { DaemonDatabase } from "../db/client";
import { parseObject } from "../db/json";
import { actionRequests } from "../db/schema";
import {
	type ActionRequestDto,
	getActionRequest,
	toActionDto,
} from "./action-service";
import { ContextError } from "./errors";

export interface ActionAdapterContext {
	requestId: string;
	actionType: string;
	target: string | null;
	payload: Record<string, unknown>;
}

export interface ActionAdapter {
	execute(context: ActionAdapterContext): Promise<Record<string, unknown>>;
}

export type ActionAdapterRegistry = Record<string, ActionAdapter>;

/** `unknown` means the side effect may have happened; the caller must reconcile. */
export class ActionExecutionError extends Error {
	readonly unknown: boolean;

	constructor(message: string, unknown = false) {
		super(message);
		this.name = "ActionExecutionError";
		this.unknown = unknown;
	}
}

const ACTION_DIR_ENV = "CTXMOOR_ACTION_DIR";
const STALE_EXECUTION_MS = 10 * 60_000;

function actionRoot(env: Record<string, string | undefined>): string {
	const configured = env[ACTION_DIR_ENV]?.trim();
	return resolve(configured || join(homedir(), ".ctxmoor", "actions"));
}

function insideRoot(root: string, target: string): boolean {
	return target === root || target.startsWith(`${root}${sep}`);
}

async function localFileWrite(
	context: ActionAdapterContext,
	env: Record<string, string | undefined>,
): Promise<Record<string, unknown>> {
	const rawPath =
		typeof context.payload.path === "string"
			? context.payload.path
			: context.target;
	const content =
		typeof context.payload.content === "string"
			? context.payload.content
			: null;
	if (!rawPath?.trim() || content === null) {
		throw new ActionExecutionError("file.write needs path and content");
	}
	const rootPath = actionRoot(env);
	await mkdir(rootPath, { recursive: true, mode: 0o700 });
	const root = await realpath(rootPath).catch(() => rootPath);
	const target = isAbsolute(rawPath)
		? resolve(rawPath)
		: resolve(root, rawPath);
	if (!insideRoot(root, target) || target === root) {
		throw new ActionExecutionError(
			"file.write path escapes the action sandbox",
		);
	}
	await mkdir(dirname(target), { recursive: true, mode: 0o700 });
	const parent = await realpath(dirname(target));
	if (!insideRoot(root, parent)) {
		throw new ActionExecutionError(
			"file.write path escapes the action sandbox",
		);
	}
	const finalPath = join(parent, basename(target));
	const temp = `${finalPath}.tmp-${randomBytes(6).toString("hex")}`;
	await writeFile(temp, content, { encoding: "utf8", mode: 0o600 });
	let renamed = false;
	try {
		await rename(temp, finalPath);
		renamed = true;
		const bytes = Buffer.byteLength(content, "utf8");
		const sha256 = createHash("sha256").update(content).digest("hex");
		return {
			kind: "file.write",
			path: relative(root, finalPath),
			bytes,
			sha256,
		};
	} catch (cause) {
		await rm(temp, { force: true }).catch(() => {});
		throw new ActionExecutionError(
			renamed
				? "file.write may have completed but receipt generation failed"
				: cause instanceof Error
					? cause.message
					: String(cause),
			renamed,
		);
	}
}

function defaultAdapters(
	env: Record<string, string | undefined>,
): ActionAdapterRegistry {
	return {
		"file.write": {
			execute: (context) => localFileWrite(context, env),
		},
	};
}

export interface ExecuteActionOptions {
	adapters?: ActionAdapterRegistry;
	env?: Record<string, string | undefined>;
	now?: () => number;
}

const inFlight = new Set<string>();

/**
 * Runs an approved action at most once. `executed` returns the stored receipt;
 * `unknown`/`failed` are terminal, so a caller never blindly repeats a write.
 */
export async function executeActionRequest(
	db: DaemonDatabase,
	requestId: string,
	options: ExecuteActionOptions = {},
): Promise<ActionRequestDto> {
	const now = options.now ?? Date.now;
	const adapters =
		options.adapters ?? defaultAdapters(options.env ?? process.env);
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

	const reload = (): typeof row => {
		const next = db
			.select()
			.from(actionRequests)
			.where(eq(actionRequests.id, requestId))
			.get();
		if (!next) {
			throw new ContextError(
				"NOT_FOUND",
				`action request not found: ${requestId}`,
			);
		}
		return next;
	};
	if (row.status === "executed") {
		return toActionDto(row);
	}
	if (
		row.status === "denied" ||
		row.status === "failed" ||
		row.status === "unknown" ||
		row.status === "cancelled"
	) {
		return toActionDto(row);
	}
	if (row.status === "pending") {
		throw new ContextError(
			"INVALID_STATE",
			"action must be approved before execution",
		);
	}
	if (row.status === "executing") {
		if (now() - row.updatedAt < STALE_EXECUTION_MS) {
			return toActionDto(row);
		}
		const at = now();
		db.update(actionRequests)
			.set({
				status: "unknown",
				executionError: "execution state unknown after restart",
				updatedAt: at,
			})
			.where(eq(actionRequests.id, requestId))
			.run();
		return toActionDto(reload());
	}
	if (inFlight.has(requestId)) {
		return toActionDto(reload());
	}

	const adapter = adapters[row.actionType];
	if (!adapter) {
		const at = now();
		db.update(actionRequests)
			.set({
				status: "failed",
				executionError: `unsupported action type: ${row.actionType}`,
				updatedAt: at,
			})
			.where(eq(actionRequests.id, requestId))
			.run();
		return toActionDto(reload());
	}

	inFlight.add(requestId);
	db.update(actionRequests)
		.set({ status: "executing", executionError: null, updatedAt: now() })
		.where(eq(actionRequests.id, requestId))
		.run();
	try {
		const receipt = await adapter.execute({
			requestId,
			actionType: row.actionType,
			target: row.target,
			payload: parseObject(row.payloadJson),
		});
		const at = now();
		db.update(actionRequests)
			.set({
				status: "executed",
				receiptJson: JSON.stringify(receipt),
				executedAt: at,
				executionError: null,
				updatedAt: at,
			})
			.where(eq(actionRequests.id, requestId))
			.run();
	} catch (cause) {
		const at = now();
		const unknown =
			cause instanceof ActionExecutionError && cause.unknown === true;
		db.update(actionRequests)
			.set({
				status: unknown ? "unknown" : "failed",
				executionError: cause instanceof Error ? cause.message : String(cause),
				updatedAt: at,
			})
			.where(eq(actionRequests.id, requestId))
			.run();
	} finally {
		inFlight.delete(requestId);
	}
	return toActionDto(reload());
}

export function executionAdapters(
	env: Record<string, string | undefined> = process.env,
): ActionAdapterRegistry {
	return defaultAdapters(env);
}

/** Auto-admit only actions this daemon can actually execute. */
export function supportsActionType(
	actionType: string,
	env: Record<string, string | undefined> = process.env,
): boolean {
	return actionType in defaultAdapters(env);
}

/** Kept for callers that already hold an agent id; the owner path uses the db. */
export function getActionForAgent(
	db: DaemonDatabase,
	agentId: string,
	requestId: string,
): ActionRequestDto {
	return getActionRequest(db, agentId, requestId);
}
