import { homedir } from "node:os";
import type {
	AgentKind,
	ScanCandidate,
	ScanRun,
	ScanStatus,
} from "@ctxmoor/core";
import { redact } from "@ctxmoor/core";
import { eq } from "drizzle-orm";
import type { DaemonDatabase } from "../db/client";
import { scanRuns } from "../db/schema";
import { defaultAdapters } from "./adapters";
import { NodeFileReader } from "./fs-reader";
import { newUlid } from "./ids";
import type { FileReader, ScanAdapter, ScanWarning } from "./types";

/** Spec §8 rule 5: one client may not hold the scan hostage. */
export const SCAN_TIMEOUT_MS = 10_000;

export class ScanTimeoutError extends Error {
	constructor(kind: AgentKind, timeoutMs: number) {
		super(`${kind} scan timed out after ${timeoutMs}ms`);
		this.name = "ScanTimeoutError";
	}
}

export class ScanPendingError extends Error {
	constructor(id: string) {
		super(`scan ${id} is still running`);
		this.name = "ScanPendingError";
	}
}

export type ClientScanStatus = "pending" | "running" | "succeeded" | "failed";

export interface ClientProgress {
	kind: AgentKind;
	status: ClientScanStatus;
	candidates: number;
	skills: number;
	mcp: number;
	errors: string[];
	warnings: ScanWarning[];
	durationMs: number | null;
}

export interface DriftEntry {
	kind: AgentKind;
	path: string;
	previousHash: string;
	currentHash: string;
}

export interface ScanStatusView {
	run: ScanRun;
	clients: ClientProgress[];
	drift: DriftEntry[];
	warnings: ScanWarning[];
}

export interface ScanResultView {
	run: ScanRun;
	candidates: ScanCandidate[];
	drift: DriftEntry[];
	warnings: ScanWarning[];
	errors: string[];
	/** False when the daemon restarted and only the persisted summary is left. */
	candidatesAvailable: boolean;
}

export interface RunState {
	id: string;
	startedAt: number;
	finishedAt: number | null;
	status: ScanStatus;
	error: string | null;
	counts: { agents: number; skills: number; mcp: number };
	clients: Map<AgentKind, ClientProgress>;
	candidates: ScanCandidate[];
	warnings: ScanWarning[];
	errors: string[];
	drift: DriftEntry[];
}

export function toScanRun(state: RunState): ScanRun {
	return {
		id: state.id,
		startedAt: state.startedAt,
		finishedAt: state.finishedAt,
		agentsFound: state.counts.agents,
		skillsFound: state.counts.skills,
		mcpFound: state.counts.mcp,
		status: state.status,
		error: state.error,
	};
}

export interface ScanStore {
	put(state: RunState): void;
	get(id: string): RunState | undefined;
	getPreviousHashes(kind: AgentKind): Record<string, string> | undefined;
	setPreviousHashes(kind: AgentKind, hashes: Record<string, string>): void;
}

/**
 * Scan candidates have no table in the 12-table schema (spec §5); results live
 * in memory for the current daemon process and the run summary is persisted.
 */
export class MemoryScanStore implements ScanStore {
	private readonly runs = new Map<string, RunState>();
	private readonly insertionOrder: string[] = [];
	private readonly previousHashes = new Map<
		AgentKind,
		Record<string, string>
	>();

	constructor(private readonly retains = 20) {}

	put(state: RunState): void {
		if (!this.runs.has(state.id)) {
			this.insertionOrder.push(state.id);
		}
		this.runs.set(state.id, state);
		this.evict();
	}

	get(id: string): RunState | undefined {
		return this.runs.get(id);
	}

	getPreviousHashes(kind: AgentKind): Record<string, string> | undefined {
		return this.previousHashes.get(kind);
	}

	setPreviousHashes(kind: AgentKind, hashes: Record<string, string>): void {
		this.previousHashes.set(kind, hashes);
	}

	private evict(): void {
		while (this.runs.size > this.retains) {
			const oldestFinished = this.insertionOrder.find(
				(id) => this.runs.get(id)?.status !== "running",
			);
			if (oldestFinished === undefined) {
				return;
			}
			this.runs.delete(oldestFinished);
			this.insertionOrder.splice(
				this.insertionOrder.indexOf(oldestFinished),
				1,
			);
		}
	}
}

export const defaultScanStore = new MemoryScanStore();

export interface ScanServiceOptions {
	db: DaemonDatabase;
	homeDir?: string;
	reader?: FileReader;
	adapters?: ScanAdapter[];
	timeoutMs?: number;
	now?: () => number;
	newId?: () => string;
	store?: ScanStore;
}

export interface ScanStartView {
	id: string;
	status: ScanStatus;
	startedAt: number;
}

export class ScanService {
	private readonly db: DaemonDatabase;
	private readonly homeDir: string;
	private readonly reader: FileReader;
	private readonly adapters: ScanAdapter[];
	private readonly timeoutMs: number;
	private readonly now: () => number;
	private readonly newId: () => string;
	private readonly store: ScanStore;

	constructor(options: ScanServiceOptions) {
		this.db = options.db;
		this.homeDir = options.homeDir ?? homedir();
		this.reader = options.reader ?? new NodeFileReader();
		this.adapters = options.adapters ?? defaultAdapters;
		this.timeoutMs = options.timeoutMs ?? SCAN_TIMEOUT_MS;
		this.now = options.now ?? Date.now;
		this.newId = options.newId ?? newUlid;
		this.store = options.store ?? defaultScanStore;
	}

	start(): ScanStartView {
		const id = `scan_${this.newId()}`;
		const startedAt = this.now();
		const clients = new Map<AgentKind, ClientProgress>();
		for (const adapter of this.adapters) {
			clients.set(adapter.kind, {
				kind: adapter.kind,
				status: "pending",
				candidates: 0,
				skills: 0,
				mcp: 0,
				errors: [],
				warnings: [],
				durationMs: null,
			});
		}
		const state: RunState = {
			id,
			startedAt,
			finishedAt: null,
			status: "running",
			error: null,
			counts: { agents: 0, skills: 0, mcp: 0 },
			clients,
			candidates: [],
			warnings: [],
			errors: [],
			drift: [],
		};
		this.db
			.insert(scanRuns)
			.values({
				id,
				startedAt,
				finishedAt: null,
				agentsFound: 0,
				skillsFound: 0,
				mcpFound: 0,
				status: "running",
				error: null,
				createdAt: startedAt,
				updatedAt: startedAt,
			})
			.run();
		this.store.put(state);
		void this.execute(state);
		return { id, status: "running", startedAt };
	}

	status(id: string): ScanStatusView | null {
		const state = this.store.get(id);
		if (state) {
			return {
				run: toScanRun(state),
				clients: [...state.clients.values()],
				drift: state.drift,
				warnings: state.warnings,
			};
		}
		const row = this.findRow(id);
		if (!row) {
			return null;
		}
		return { run: row, clients: [], drift: [], warnings: [] };
	}

	result(id: string): ScanResultView | null {
		const state = this.store.get(id);
		if (state) {
			if (state.status === "running") {
				throw new ScanPendingError(id);
			}
			return {
				run: toScanRun(state),
				candidates: state.candidates,
				drift: state.drift,
				warnings: state.warnings,
				errors: state.errors,
				candidatesAvailable: true,
			};
		}
		const row = this.findRow(id);
		if (!row) {
			return null;
		}
		return {
			run: row,
			candidates: [],
			drift: [],
			warnings: [],
			errors: [],
			candidatesAvailable: false,
		};
	}

	private findRow(id: string): ScanRun | null {
		const row = this.db
			.select()
			.from(scanRuns)
			.where(eq(scanRuns.id, id))
			.get();
		if (!row) {
			return null;
		}
		return {
			id: row.id,
			startedAt: row.startedAt,
			finishedAt: row.finishedAt,
			agentsFound: row.agentsFound,
			skillsFound: row.skillsFound,
			mcpFound: row.mcpFound,
			status: row.status,
			error: row.error,
		};
	}

	private async execute(state: RunState): Promise<void> {
		try {
			await Promise.all(
				this.adapters.map((adapter) => this.runAdapter(state, adapter)),
			);
		} catch (error) {
			state.errors.push(toSafeMessage(error));
		}

		const succeeded = [...state.clients.values()].some(
			(client) => client.status === "succeeded",
		);
		state.status = succeeded ? "succeeded" : "failed";
		state.finishedAt = this.now();
		state.counts = {
			agents: state.candidates.filter((item) => item.kind === "agent").length,
			skills: state.candidates.filter((item) => item.kind === "skill").length,
			mcp: state.candidates.filter((item) => item.kind === "mcp").length,
		};
		state.error =
			state.status === "failed"
				? state.errors.join("; ") || "all clients failed"
				: state.errors.length > 0
					? state.errors.join("; ")
					: null;

		try {
			this.db
				.update(scanRuns)
				.set({
					finishedAt: state.finishedAt,
					agentsFound: state.counts.agents,
					skillsFound: state.counts.skills,
					mcpFound: state.counts.mcp,
					status: state.status,
					error: state.error,
					updatedAt: state.finishedAt,
				})
				.where(eq(scanRuns.id, state.id))
				.run();
		} catch (error) {
			state.errors.push(`failed to persist scan run: ${toSafeMessage(error)}`);
		}
	}

	/** One adapter's failure — including timeout — never touches the others. */
	private async runAdapter(
		state: RunState,
		adapter: ScanAdapter,
	): Promise<void> {
		const client = state.clients.get(adapter.kind);
		if (!client) {
			return;
		}
		const started = this.now();
		client.status = "running";
		try {
			const output = await withTimeout(
				adapter.scan({ homeDir: this.homeDir, fs: this.reader }),
				this.timeoutMs,
				() => new ScanTimeoutError(adapter.kind, this.timeoutMs),
			);
			client.status = "succeeded";
			client.candidates = output.candidates.length;
			client.skills = output.candidates.filter(
				(item) => item.kind === "skill",
			).length;
			client.mcp = output.candidates.filter(
				(item) => item.kind === "mcp",
			).length;
			client.errors = output.errors;
			client.warnings = output.warnings;
			state.candidates.push(...output.candidates);
			state.warnings.push(...output.warnings);
			state.errors.push(...output.errors);
			this.recordDrift(state, adapter.kind, output.hashes);
		} catch (error) {
			client.status = "failed";
			const message = toSafeMessage(error);
			client.errors.push(message);
			state.errors.push(`${adapter.kind}: ${message}`);
		} finally {
			client.durationMs = this.now() - started;
		}
	}

	private recordDrift(
		state: RunState,
		kind: AgentKind,
		hashes: Record<string, string>,
	): void {
		const previous = this.store.getPreviousHashes(kind);
		if (previous) {
			for (const [path, currentHash] of Object.entries(hashes)) {
				const previousHash = previous[path];
				if (previousHash !== undefined && previousHash !== currentHash) {
					state.drift.push({ kind, path, previousHash, currentHash });
					state.warnings.push({
						kind,
						code: "config-drift",
						path,
						message: `config changed since the previous scan: ${path}`,
					});
				}
			}
		}
		this.store.setPreviousHashes(kind, hashes);
	}
}

export function createScanService(options: ScanServiceOptions): ScanService {
	return new ScanService(options);
}

function withTimeout<T>(
	promise: Promise<T>,
	timeoutMs: number,
	onTimeout: () => Error,
): Promise<T> {
	return new Promise<T>((resolve, reject) => {
		const timer = setTimeout(() => reject(onTimeout()), timeoutMs);
		promise.then(
			(value) => {
				clearTimeout(timer);
				resolve(value);
			},
			(error) => {
				clearTimeout(timer);
				reject(error);
			},
		);
	});
}

function toSafeMessage(error: unknown): string {
	const message = error instanceof Error ? error.message : String(error);
	return redact(message);
}
