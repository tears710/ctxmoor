import { createHash, randomBytes } from "node:crypto";
import {
	type Agent,
	type AgentKind,
	AgentKindSchema,
	AgentSchema,
	redact,
} from "@ctxmoor/core";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { agentClients, runtimeLeases } from "../db/schema";
import { AuditService, type ServiceDatabase, serviceTime } from "./audit";
import { newId } from "./ids";

type AgentRow = typeof agentClients.$inferSelect;
export type AgentDTO = Agent & { hasKey: boolean; maskedKey: string | null };
const Text = z
	.string()
	.trim()
	.min(1)
	.max(4096)
	.refine(
		(value) =>
			!/\p{Cc}/u.test(value) &&
			redact(value) === value &&
			!/ctxmcp_live_/i.test(value),
	);
const RegisterSchema = z
	.object({
		kind: AgentKindSchema,
		name: Text,
		version: Text.optional(),
		configPath: Text.optional(),
	})
	.strict();
function hash(token: string): string {
	return createHash("sha256").update(token).digest("hex");
}
function dto(row: AgentRow): AgentDTO {
	return {
		...AgentSchema.parse({
			id: row.id,
			kind: row.kind,
			name: row.name,
			version: row.version,
			configPath: row.configPath,
			status: row.status,
			lastSeenAt: row.lastSeenAt,
		}),
		hasKey: row.apiKeyHash !== null,
		maskedKey: row.apiKeyHash === null ? null : "ctx_agent_***",
	};
}
function read(db: ServiceDatabase, id: string): AgentRow {
	const row = db
		.select()
		.from(agentClients)
		.where(eq(agentClients.id, id))
		.get();
	if (!row) throw new Error("Agent not found");
	return row;
}
function invalidate(db: ServiceDatabase, id: string, now: number): void {
	db.update(runtimeLeases)
		.set({ status: "revoked", updatedAt: now })
		.where(
			and(
				eq(runtimeLeases.agentId, id),
				inArray(runtimeLeases.status, ["issued", "active"]),
			),
		)
		.run();
}

export class AgentService {
	private readonly now: () => number;
	constructor(
		private readonly db: ServiceDatabase,
		options: { now?: () => number } = {},
	) {
		this.now = options.now ?? Date.now;
	}
	register(
		input: {
			kind: AgentKind;
			name: string;
			version?: string;
			configPath?: string;
		},
		actor: string,
	): AgentDTO {
		const parsed = RegisterSchema.safeParse(input);
		if (!parsed.success) throw new Error("Invalid Agent input");
		const now = serviceTime(this.now);
		return this.db.transaction((tx) => {
			const existing = tx
				.select()
				.from(agentClients)
				.where(
					and(
						eq(agentClients.kind, parsed.data.kind),
						eq(agentClients.name, parsed.data.name),
					),
				)
				.get();
			const row = existing
				? tx
						.update(agentClients)
						.set({
							version: parsed.data.version ?? existing.version,
							configPath: parsed.data.configPath ?? existing.configPath,
							updatedAt: now,
						})
						.where(eq(agentClients.id, existing.id))
						.returning()
						.get()
				: tx
						.insert(agentClients)
						.values({
							id: newId("agent", now),
							...parsed.data,
							status: "active",
							createdAt: now,
							updatedAt: now,
						})
						.returning()
						.get();
			if (!row) throw new Error("Agent registration failed");
			new AuditService(tx, { now: () => now }).record({
				actor,
				kind: "writeback",
				result: "succeeded",
				ref: row.id,
				policy: { operation: "agent.register" },
			});
			return dto(row);
		});
	}
	list(): AgentDTO[] {
		return this.db.select().from(agentClients).all().map(dto);
	}
	get(id: string): AgentDTO {
		return dto(read(this.db, id));
	}
	issueKey(id: string, actor: string): { agent: AgentDTO; key: string } {
		const now = serviceTime(this.now);
		return this.db.transaction((tx) => {
			const agent = read(tx, id);
			if (agent.status !== "active") throw new Error("Agent inactive");
			const key = `ctx_agent_${randomBytes(32).toString("hex")}`;
			const row = tx
				.update(agentClients)
				.set({ apiKeyHash: hash(key), updatedAt: now })
				.where(eq(agentClients.id, id))
				.returning()
				.get();
			if (!row) throw new Error("Agent key issue failed");
			invalidate(tx, id, now);
			new AuditService(tx, { now: () => now }).record({
				actor,
				kind: "writeback",
				result: "succeeded",
				ref: id,
				policy: { operation: "agent.issueKey" },
			});
			return { agent: dto(row), key };
		});
	}
	pause(id: string, actor: string): AgentDTO {
		return this.change(id, actor, "pause");
	}
	resume(id: string, actor: string): AgentDTO {
		return this.change(id, actor, "resume");
	}
	revokeKey(id: string, actor: string): AgentDTO {
		return this.change(id, actor, "revokeKey");
	}
	private change(
		id: string,
		actor: string,
		operation: "pause" | "resume" | "revokeKey",
	): AgentDTO {
		const now = serviceTime(this.now);
		return this.db.transaction((tx) => {
			read(tx, id);
			const row = tx
				.update(agentClients)
				.set({
					...(operation === "revokeKey"
						? { apiKeyHash: null }
						: {
								status:
									operation === "pause"
										? ("paused" as const)
										: ("active" as const),
							}),
					updatedAt: now,
				})
				.where(eq(agentClients.id, id))
				.returning()
				.get();
			if (!row) throw new Error("Agent state update failed");
			if (operation !== "resume") invalidate(tx, id, now);
			new AuditService(tx, { now: () => now }).record({
				actor,
				kind: "writeback",
				result: "succeeded",
				ref: id,
				policy: { operation: `agent.${operation}`, status: row.status },
			});
			return dto(row);
		});
	}
	authenticate(token: string): AgentDTO {
		const now = serviceTime(this.now);
		const result = this.db.transaction((tx) => {
			const row =
				typeof token === "string" && /^ctx_agent_[a-f0-9]{64}$/.test(token)
					? tx
							.select()
							.from(agentClients)
							.where(eq(agentClients.apiKeyHash, hash(token)))
							.get()
					: undefined;
			if (!row || row.status !== "active") {
				new AuditService(tx, { now: () => now }).record({
					actor: "anonymous",
					kind: "deny",
					result: "denied",
					policy: {
						operation: "agent.authenticate",
						code: "invalid_agent_key",
					},
				});
				return null;
			}
			const updated = tx
				.update(agentClients)
				.set({ lastSeenAt: now, updatedAt: now })
				.where(eq(agentClients.id, row.id))
				.returning()
				.get();
			if (!updated) throw new Error("Agent authentication failed");
			new AuditService(tx, { now: () => now }).record({
				actor: row.id,
				kind: "load",
				result: "allowed",
				policy: { operation: "agent.authenticate" },
			});
			return dto(updated);
		});
		if (!result) throw new Error("Agent authentication denied");
		return result;
	}
}
