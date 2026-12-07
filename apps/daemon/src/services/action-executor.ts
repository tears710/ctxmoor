import { createHash, randomBytes } from "node:crypto";
import { lookup as dnsLookup } from "node:dns/promises";
import { mkdir, realpath, rename, rm, writeFile } from "node:fs/promises";
import { isIP } from "node:net";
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

const WEBHOOK_TIMEOUT_MS = 10_000;
const WEBHOOK_BODY_LIMIT = 1_000_000;
const ALLOW_PRIVATE_ENV = "CTXMOOR_ACTION_ALLOW_PRIVATE";

type LookupFn = typeof dnsLookup;

export interface MailMessage {
	to: string[];
	subject: string;
	body: string;
	from?: string;
}

export type MailSender = (
	message: MailMessage,
) => Promise<{ code: number; stderr?: string }>;

interface AdapterDeps {
	env: Record<string, string | undefined>;
	fetchImpl: typeof fetch;
	lookupImpl: LookupFn;
	mailSender: MailSender;
}

function privateIPv4(address: string): boolean {
	const parts = address.split(".").map(Number);
	if (parts.length !== 4 || parts.some((part) => Number.isNaN(part)))
		return true;
	const [a, b] = parts as [number, number, number, number];
	return (
		a === 0 ||
		a === 10 ||
		a === 127 ||
		(a === 169 && b === 254) ||
		(a === 172 && b >= 16 && b <= 31) ||
		(a === 192 && b === 168) ||
		(a === 100 && b >= 64 && b <= 127)
	);
}

function privateAddress(address: string): boolean {
	const version = isIP(address);
	if (version === 4) return privateIPv4(address);
	if (version === 6) {
		const lower = address.toLowerCase();
		return (
			lower === "::1" ||
			lower === "::" ||
			lower.startsWith("fc") ||
			lower.startsWith("fd") ||
			lower.startsWith("fe8") ||
			lower.startsWith("fe9") ||
			lower.startsWith("fea") ||
			lower.startsWith("feb") ||
			lower.startsWith("::ffff:127.") ||
			lower.startsWith("::ffff:10.") ||
			lower.startsWith("::ffff:192.168.")
		);
	}
	return true;
}

async function webhookTarget(raw: string, deps: AdapterDeps): Promise<URL> {
	const allowPrivate = deps.env[ALLOW_PRIVATE_ENV] === "1";
	let url: URL;
	try {
		url = new URL(raw);
	} catch {
		throw new ActionExecutionError("webhook url is invalid");
	}
	if (url.username || url.password) {
		throw new ActionExecutionError("webhook url must not embed credentials");
	}
	if (
		url.protocol !== "https:" &&
		!(allowPrivate && url.protocol === "http:")
	) {
		throw new ActionExecutionError("webhook url must use https");
	}
	if (!allowPrivate) {
		const literal = url.hostname.replace(/^\[|\]$/g, "");
		if (isIP(literal) && privateAddress(literal)) {
			throw new ActionExecutionError("webhook url points to a private address");
		}
		let addresses: Array<{ address: string }>;
		try {
			addresses = await deps.lookupImpl(url.hostname, { all: true });
		} catch {
			throw new ActionExecutionError("webhook host cannot be resolved");
		}
		if (addresses.some((entry) => privateAddress(entry.address))) {
			throw new ActionExecutionError(
				"webhook host resolves to a private address",
			);
		}
	}
	return url;
}

async function webhookPost(
	context: ActionAdapterContext,
	deps: AdapterDeps,
): Promise<Record<string, unknown>> {
	const raw =
		typeof context.payload.url === "string"
			? context.payload.url
			: context.target;
	if (!raw?.trim()) {
		throw new ActionExecutionError("webhook.post needs a url");
	}
	const payload = context.payload.body ?? {};
	const body = JSON.stringify(payload);
	if (Buffer.byteLength(body, "utf8") > WEBHOOK_BODY_LIMIT) {
		throw new ActionExecutionError("webhook body exceeds 1 MB");
	}
	const url = await webhookTarget(raw, deps);
	let response: Response;
	try {
		response = await deps.fetchImpl(url, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body,
			redirect: "manual",
			signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
		});
	} catch (cause) {
		throw new ActionExecutionError(
			`webhook delivery unknown: ${cause instanceof Error ? cause.message : String(cause)}`,
			true,
		);
	}
	const text = await response.text().catch(() => "");
	const bytes = Buffer.byteLength(text, "utf8");
	const sha256 = createHash("sha256").update(text).digest("hex");
	if (response.status < 200 || response.status >= 300) {
		throw new ActionExecutionError(
			`webhook returned HTTP ${response.status} (response sha256 ${sha256.slice(0, 12)})`,
		);
	}
	return {
		kind: "webhook.post",
		status: response.status,
		ok: true,
		responseBytes: bytes,
		responseSha256: sha256,
	};
}

const MAIL_TIMEOUT_MS = 15_000;
const MAIL_BODY_LIMIT = 100_000;
const EMAIL_RE = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;

function headerValue(value: unknown, field: string): string {
	if (typeof value !== "string" || !value.trim()) {
		throw new ActionExecutionError(`email.send needs ${field}`);
	}
	if (/[\r\n]/.test(value)) {
		throw new ActionExecutionError(`email.send ${field} contains a newline`);
	}
	return value.trim().slice(0, 200);
}

function mailRecipients(value: unknown): string[] {
	const raw = Array.isArray(value)
		? value.filter((entry): entry is string => typeof entry === "string")
		: typeof value === "string"
			? value.split(/[,;]/)
			: [];
	const recipients = [...new Set(raw.map((entry) => entry.trim()))].filter(
		Boolean,
	);
	if (recipients.length === 0 || recipients.length > 5) {
		throw new ActionExecutionError("email.send needs 1-5 recipients");
	}
	for (const recipient of recipients) {
		if (!EMAIL_RE.test(recipient)) {
			throw new ActionExecutionError("email.send recipient is invalid");
		}
	}
	return recipients;
}

function defaultMailSender(
	env: Record<string, string | undefined>,
): MailSender {
	return async (message) => {
		const configured = env.CTXMOOR_MAIL_COMMAND?.trim();
		if (!configured) {
			return { code: 127, stderr: "CTXMOOR_MAIL_COMMAND is not configured" };
		}
		const parts = configured.split(/\s+/);
		const file = parts[0];
		if (!file) {
			return { code: 127, stderr: "CTXMOOR_MAIL_COMMAND is empty" };
		}
		const args = parts.slice(1);
		const rfc822 = [
			`To: ${message.to.join(", ")}`,
			`Subject: ${message.subject}`,
			message.from ? `From: ${message.from}` : null,
			"Content-Type: text/plain; charset=utf-8",
			"",
			message.body,
		]
			.filter((line): line is string => line !== null)
			.join("\r\n");
		const proc = Bun.spawn({
			cmd: [file, ...args, "-t"],
			stdin: "pipe",
			stdout: "pipe",
			stderr: "pipe",
		});
		proc.stdin.write(rfc822);
		proc.stdin.end();
		const timer = setTimeout(() => proc.kill(), MAIL_TIMEOUT_MS);
		try {
			const code = await proc.exited;
			const stderr = await new Response(proc.stderr).text();
			return { code, stderr };
		} finally {
			clearTimeout(timer);
		}
	};
}

async function emailSend(
	context: ActionAdapterContext,
	deps: AdapterDeps,
): Promise<Record<string, unknown>> {
	// Payload strings pass through redaction, so recipients ride on `target`.
	const recipients = mailRecipients(context.target);
	const subject = headerValue(context.payload.subject, "subject");
	const body =
		typeof context.payload.body === "string" ? context.payload.body : "";
	if (Buffer.byteLength(body, "utf8") > MAIL_BODY_LIMIT) {
		throw new ActionExecutionError("email.send body exceeds 100 KB");
	}
	const from =
		typeof context.payload.from === "string" && context.payload.from.trim()
			? headerValue(context.payload.from, "from")
			: undefined;
	let result: { code: number; stderr?: string };
	try {
		result = await deps.mailSender({ to: recipients, subject, body, from });
	} catch (cause) {
		throw new ActionExecutionError(
			`email delivery unknown: ${cause instanceof Error ? cause.message : String(cause)}`,
			true,
		);
	}
	if (result.code === 127) {
		throw new ActionExecutionError(
			"email.send mail bridge is not configured (CTXMOOR_MAIL_COMMAND)",
		);
	}
	if (result.code !== 0) {
		throw new ActionExecutionError(
			`email bridge exited ${result.code}: ${(result.stderr ?? "").slice(0, 200)}`,
		);
	}
	return {
		kind: "email.send",
		recipients: recipients.length,
		subjectSha256: createHash("sha256").update(subject).digest("hex"),
		bytes: Buffer.byteLength(body, "utf8"),
	};
}

function defaultAdapters(deps: AdapterDeps): ActionAdapterRegistry {
	return {
		"file.write": {
			execute: (context) => localFileWrite(context, deps.env),
		},
		"webhook.post": {
			execute: (context) => webhookPost(context, deps),
		},
		"email.send": {
			execute: (context) => emailSend(context, deps),
		},
	};
}

function adapterDeps(
	env: Record<string, string | undefined>,
	overrides: Pick<
		ExecuteActionOptions,
		"fetchImpl" | "lookupImpl" | "mailSender"
	> = {},
): AdapterDeps {
	return {
		env,
		fetchImpl: overrides.fetchImpl ?? fetch,
		lookupImpl: overrides.lookupImpl ?? dnsLookup,
		mailSender: overrides.mailSender ?? defaultMailSender(env),
	};
}

export interface ExecuteActionOptions {
	adapters?: ActionAdapterRegistry;
	env?: Record<string, string | undefined>;
	now?: () => number;
	fetchImpl?: typeof fetch;
	lookupImpl?: LookupFn;
	mailSender?: MailSender;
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
	const env = options.env ?? process.env;
	const adapters =
		options.adapters ??
		defaultAdapters(
			adapterDeps(env, {
				fetchImpl: options.fetchImpl,
				lookupImpl: options.lookupImpl,
				mailSender: options.mailSender,
			}),
		);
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
	return defaultAdapters(adapterDeps(env));
}

/** Auto-admit only actions this daemon can actually execute. */
export function supportsActionType(
	actionType: string,
	env: Record<string, string | undefined> = process.env,
): boolean {
	return actionType in defaultAdapters(adapterDeps(env));
}

/** Kept for callers that already hold an agent id; the owner path uses the db. */
export function getActionForAgent(
	db: DaemonDatabase,
	agentId: string,
	requestId: string,
): ActionRequestDto {
	return getActionRequest(db, agentId, requestId);
}
