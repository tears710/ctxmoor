import { createHash } from "node:crypto";
import {
	type AgentKind,
	AgentKindSchema,
	type CapabilityDependencies,
	CapabilityDependenciesSchema,
	type CapabilityType,
	type EffectiveGrantInput,
	effectiveGrant,
	McpServerSchema,
	narrowScopes,
	redact,
	type Scope,
	ScopeSchema,
	ScopesSchema,
} from "@ctxmoor/core";
import { eq } from "drizzle-orm";
import { z } from "zod";
import type { DaemonDatabase } from "../db/index";
import {
	auditEvents,
	credentialBindings,
	mcpServers,
	skillPacks,
} from "../db/schema";
import { newId } from "./ids";

export type ToolDefinition = {
	name: string;
	scopes: Scope[];
	dependencies: CapabilityDependencies;
};
export type CapabilityRecord = {
	id: string;
	type: "skill" | "mcp" | "credential";
	name: string;
	version: string | number;
	scopes: Scope[];
	dependencies: CapabilityDependencies;
	status: string;
	evalStatus: "untested" | "passed" | "failed" | null;
	tools: ToolDefinition[];
	evalReport: Record<string, unknown> | null;
};
export type SkillInput = {
	name: string;
	version: string;
	sourcePath: string;
	compatibleAgents: AgentKind[];
	manifest: {
		description?: string;
		scopes: Scope[];
		dependencies: CapabilityDependencies;
	};
};
export type McpInput = {
	name: string;
	version: string;
	transport: "stdio" | "http";
	endpoint?: string;
	command?: { command: string; args: string[]; envNames?: string[] };
	tools: ToolDefinition[];
	credentialId?: string;
};
type RegistryDatabase = Pick<DaemonDatabase, "select" | "insert" | "update">;
const Text = z
	.string()
	.min(1)
	.max(4096)
	.refine((value) => value.trim() === value && !/\p{Cc}/u.test(value));
const ManifestSchema = z
	.object({
		description: z.string().max(16_384).optional(),
		scopes: ScopesSchema,
		dependencies: CapabilityDependenciesSchema,
	})
	.strict();
const SkillInputSchema = z
	.object({
		name: Text,
		version: Text,
		sourcePath: Text,
		compatibleAgents: z.array(AgentKindSchema),
		manifest: ManifestSchema,
	})
	.strict();
const ToolSchema = McpServerSchema.shape.tools.element.extend({
	name: z.string().regex(/^[A-Za-z0-9_.-]{1,128}$/),
});
const CommandSchema = z
	.object({
		command: Text.refine((value) => !/[\s=;&|`$<>]/.test(value)),
		args: z.array(z.string().max(4096)),
		envNames: z.array(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/)).optional(),
	})
	.strict();
const McpInputSchema = z
	.object({
		name: Text,
		version: Text,
		transport: z.enum(["stdio", "http"]),
		endpoint: Text.optional(),
		command: CommandSchema.optional(),
		tools: z.array(ToolSchema),
		credentialId: Text.optional(),
	})
	.strict()
	.superRefine((value, context) => {
		if (
			(value.transport === "stdio" &&
				(!value.command || value.endpoint !== undefined)) ||
			(value.transport === "http" &&
				(!value.endpoint || value.command !== undefined))
		) {
			context.addIssue({
				code: "custom",
				message: "Transport requires exactly one matching connection",
			});
		}
		if (
			new Set(value.tools.map((tool) => tool.name)).size !== value.tools.length
		) {
			context.addIssue({ code: "custom", message: "Duplicate MCP tool names" });
		}
	});
const SECRET_ARGUMENT =
	/(?:^|[^a-z0-9])(?:api[-_]?key|access[-_]?token|refresh[-_]?token|id[-_]?token|auth[-_]?token|client[-_]?secret|private[-_]?key|key|credentials?|secret|tokens?|password|passwd|passphrase|authorization|cookies?)(?:[^a-z0-9]|$)/i;
const ENV_ASSIGNMENT = /^(?:--?env(?:ironment)?=)?[A-Za-z_][A-Za-z0-9_]*=/;
const SECRET_QUERY =
	/(?:key|token|secret|password|passwd|authorization|cookie)/i;

function assertNoSecrets(value: unknown): void {
	if (typeof value === "string") {
		if (
			redact(value) !== value ||
			/-----BEGIN[^\r\n]*PRIVATE KEY-----/.test(value)
		) {
			throw new Error("Sensitive information must use a credential binding");
		}
		// Inspect URLs wherever they occur (including command arguments), never fetch them.
		for (const match of value.matchAll(/https?:\/\/[^\s"'<>]+/gi)) {
			const url = new URL(match[0]);
			if (
				url.username ||
				url.password ||
				[...url.searchParams.keys()].some((key) => SECRET_QUERY.test(key))
			) {
				throw new Error("Credentials are forbidden in URLs");
			}
		}
	} else if (Array.isArray(value)) value.forEach(assertNoSecrets);
	else if (value !== null && typeof value === "object") {
		for (const [key, child] of Object.entries(value)) {
			assertNoSecrets(key);
			assertNoSecrets(child);
		}
	}
}
function validateMcp(input: unknown): McpInput {
	const parsed = McpInputSchema.parse(input);
	McpServerSchema.parse({
		id: "validation",
		name: parsed.name,
		version: parsed.version,
		transport: parsed.transport,
		endpoint: parsed.endpoint,
		tools: parsed.tools,
		health: "unknown",
		evalStatus: "untested",
		status: "registered",
	});
	assertNoSecrets(parsed);
	if (
		parsed.command?.args.some(
			(arg) => SECRET_ARGUMENT.test(arg) || ENV_ASSIGNMENT.test(arg),
		)
	) {
		throw new Error(
			"Secret arguments and environment values are forbidden; use envNames and a credential binding",
		);
	}
	return parsed;
}
function validateSkill(input: unknown): SkillInput {
	const parsed = SkillInputSchema.parse(input);
	assertNoSecrets(parsed);
	return parsed;
}
function distinctScopes(scopes: Scope[]): Scope[] {
	const unique = new Map<string, Scope>();
	for (const scope of ScopesSchema.parse(scopes))
		unique.set(canonical(scope), scope);
	// Do NOT union IDs and actions: doing so creates unauthorized Cartesian products.
	return [...unique.values()];
}
function canonical(value: unknown): string {
	if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
	if (value !== null && typeof value === "object")
		return `{${Object.entries(value)
			.filter(([, child]) => child !== undefined)
			.sort(([left], [right]) => (left === right ? 0 : left < right ? -1 : 1))
			.map(([key, child]) => `${JSON.stringify(key)}:${canonical(child)}`)
			.join(",")}}`;
	return JSON.stringify(value) ?? "null";
}

export function getCapability(
	database: RegistryDatabase,
	type: CapabilityType,
	id: string,
): CapabilityRecord {
	if (type === "skill") {
		const row = database
			.select()
			.from(skillPacks)
			.where(eq(skillPacks.id, id))
			.get();
		if (!row) throw new Error("Capability not found");
		const manifest = ManifestSchema.parse(row.manifestJson);
		return {
			id: row.id,
			type,
			name: row.name,
			version: row.version,
			scopes: ScopesSchema.parse(manifest.scopes),
			dependencies: manifest.dependencies,
			status: row.status,
			evalStatus: row.evalStatus,
			tools: [],
			evalReport: row.evalReportJson ?? null,
		};
	}
	if (type === "mcp") {
		const row = database
			.select()
			.from(mcpServers)
			.where(eq(mcpServers.id, id))
			.get();
		if (!row) throw new Error("Capability not found");
		const tools = z.array(ToolSchema).parse(row.toolsJson);
		return {
			id: row.id,
			type,
			name: row.name,
			version: row.version,
			scopes: distinctScopes(tools.flatMap((tool) => tool.scopes)),
			dependencies: {
				toolRequired: true,
				credentialRequired:
					!!row.credentialId ||
					tools.some((tool) => tool.dependencies.credentialRequired),
			},
			status: row.status,
			evalStatus: row.evalStatus,
			tools,
			evalReport: row.evalReportJson ?? null,
		};
	}
	if (type !== "credential") throw new Error("Invalid capability type");
	const row = database
		.select({
			id: credentialBindings.id,
			provider: credentialBindings.provider,
			version: credentialBindings.version,
			scopes: credentialBindings.scopesJson,
			status: credentialBindings.status,
		})
		.from(credentialBindings)
		.where(eq(credentialBindings.id, id))
		.get();
	if (!row) throw new Error("Capability not found");
	return {
		id: row.id,
		type,
		name: row.provider,
		version: row.version,
		scopes: ScopesSchema.parse(row.scopes),
		dependencies: { toolRequired: false, credentialRequired: false },
		status: row.status,
		evalStatus: null,
		tools: [],
		evalReport: null,
	};
}
export function listCapabilities(
	database: RegistryDatabase,
	type?: CapabilityType,
): CapabilityRecord[] {
	if (type !== undefined && !["skill", "mcp", "credential"].includes(type))
		throw new Error("Invalid capability type");
	const result: CapabilityRecord[] = [];
	if (!type || type === "skill")
		for (const row of database
			.select({ id: skillPacks.id })
			.from(skillPacks)
			.all())
			result.push(getCapability(database, "skill", row.id));
	if (!type || type === "mcp")
		for (const row of database
			.select({ id: mcpServers.id })
			.from(mcpServers)
			.all())
			result.push(getCapability(database, "mcp", row.id));
	if (!type || type === "credential")
		for (const row of database
			.select({ id: credentialBindings.id })
			.from(credentialBindings)
			.all())
			result.push(getCapability(database, "credential", row.id));
	return result;
}
function covered(parent: Scope[], child: Scope[]): boolean {
	try {
		narrowScopes(parent, child);
		return child.length > 0;
	} catch {
		return false;
	}
}
function rejects(operation: () => unknown): boolean {
	try {
		operation();
		return false;
	} catch {
		return true;
	}
}

export class RegistryService {
	private readonly now: () => number;
	constructor(
		private readonly database: DaemonDatabase,
		options: { now?: () => number } = {},
	) {
		this.now = options.now ?? Date.now;
	}
	private audit(
		database: RegistryDatabase,
		actor: string,
		operation: string,
		type: CapabilityType,
		id: string,
		version: string | number,
		result: string,
		now: number,
	): void {
		Text.parse(actor);
		database
			.insert(auditEvents)
			.values({
				id: newId("audit", now),
				actor,
				traceId: newId("trace", now),
				result,
				evidenceRef: id,
				occurredAt: now,
				createdAt: now,
				updatedAt: now,
				policyJson: {
					operation,
					capabilityType: type,
					capabilityId: id,
					version,
				},
				authorizationSnapshotJson: {},
			})
			.run();
	}
	registerSkill(input: SkillInput, actor: string): CapabilityRecord {
		const parsed = validateSkill(input);
		const now = this.now();
		const id = newId("skill", now);
		return this.database.transaction((tx) => {
			tx.insert(skillPacks)
				.values({
					id,
					name: parsed.name,
					version: parsed.version,
					sourcePath: parsed.sourcePath,
					manifestJson: parsed.manifest,
					compatibleAgentsJson: parsed.compatibleAgents,
					evalStatus: "untested",
					status: "registered",
					createdAt: now,
					updatedAt: now,
				})
				.run();
			this.audit(
				tx,
				actor,
				"register",
				"skill",
				id,
				parsed.version,
				"registered",
				now,
			);
			return getCapability(tx, "skill", id);
		});
	}
	registerMcp(input: McpInput, actor: string): CapabilityRecord {
		const parsed = validateMcp(input);
		const now = this.now();
		const id = newId("mcp", now);
		return this.database.transaction((tx) => {
			if (parsed.credentialId)
				getCapability(tx, "credential", parsed.credentialId);
			tx.insert(mcpServers)
				.values({
					id,
					name: parsed.name,
					version: parsed.version,
					transport: parsed.transport,
					endpoint: parsed.endpoint ?? null,
					commandJson: parsed.command ?? null,
					toolsJson: parsed.tools,
					credentialId: parsed.credentialId ?? null,
					evalStatus: "untested",
					status: "registered",
					createdAt: now,
					updatedAt: now,
				})
				.run();
			this.audit(
				tx,
				actor,
				"register",
				"mcp",
				id,
				parsed.version,
				"registered",
				now,
			);
			return getCapability(tx, "mcp", id);
		});
	}

	evaluate(type: "skill" | "mcp", id: string, actor: string): CapabilityRecord {
		if (type !== "skill" && type !== "mcp")
			throw new Error("Only skills and MCP servers can be evaluated");
		const now = this.now();
		return this.database.transaction((tx) => {
			const skill =
				type === "skill"
					? tx.select().from(skillPacks).where(eq(skillPacks.id, id)).get()
					: undefined;
			const mcp =
				type === "mcp"
					? tx.select().from(mcpServers).where(eq(mcpServers.id, id)).get()
					: undefined;
			if (!skill && !mcp) throw new Error("Capability not found");
			const snapshot = skill
				? {
						name: skill.name,
						version: skill.version,
						sourcePath: skill.sourcePath,
						compatibleAgents: skill.compatibleAgentsJson,
						manifest: skill.manifestJson,
					}
				: {
						name: mcp!.name,
						version: mcp!.version,
						transport: mcp!.transport,
						...(mcp!.endpoint !== null ? { endpoint: mcp!.endpoint } : {}),
						...(mcp!.commandJson !== null ? { command: mcp!.commandJson } : {}),
						tools: mcp!.toolsJson,
						...(mcp!.credentialId ? { credentialId: mcp!.credentialId } : {}),
					};
			const checks: { name: string; passed: boolean; detail: string }[] = [];
			const check = (name: string, test: () => boolean, detail: string) => {
				let passed = false;
				try {
					passed = test();
				} catch {
					/* Reports contain codes, never raw secret-bearing errors. */
				}
				checks.push({ name, passed, detail });
			};
			let capability: CapabilityRecord | undefined;
			check(
				"structure",
				() => {
					if (skill) validateSkill(snapshot);
					else validateMcp(snapshot);
					capability = getCapability(tx, type, id);
					return true;
				},
				"Strict versioned metadata and Core schemas; no executable code is loaded",
			);
			check(
				"sensitive_information",
				() => {
					assertNoSecrets(snapshot);
					if (mcp) validateMcp(snapshot);
					return true;
				},
				"Reject inline secrets, URL credentials, environment values and secret arguments",
			);
			check(
				"compatibility",
				() =>
					skill
						? z
								.array(AgentKindSchema)
								.nonempty()
								.parse(skill.compatibleAgentsJson).length > 0 &&
							new Set(skill.compatibleAgentsJson).size ===
								skill.compatibleAgentsJson.length
						: !!mcp &&
							["stdio", "http"].includes(mcp.transport) &&
							!!capability?.tools.length,
				"Supported AgentKind declarations or transport and named MCP tools; not a live-client probe",
			);
			check(
				"registered",
				() => (skill?.status ?? mcp?.status) === "registered",
				"Deprecated versions cannot pass evaluation",
			);
			check(
				"scopes",
				() =>
					!!capability?.scopes.length &&
					(type !== "mcp" ||
						capability.tools.every((tool) => tool.scopes.length > 0)),
				"Every capability/tool must declare nonempty structured scopes",
			);
			check(
				"dependency_contract",
				() => {
					if (!capability) return false;
					CapabilityDependenciesSchema.parse(capability.dependencies);
					return capability.tools.every(
						(tool) => !!CapabilityDependenciesSchema.parse(tool.dependencies),
					);
				},
				"Explicit boolean dependency declarations, never string-scope adapters",
			);
			const dependencyVersions: {
				type: CapabilityType;
				id: string;
				version: string | number;
			}[] = [];
			check(
				"dependencies",
				() => {
					if (!capability) return false;
					if (capability.dependencies.credentialRequired) {
						const candidates = mcp?.credentialId
							? [getCapability(tx, "credential", mcp.credentialId)]
							: type === "skill"
								? listCapabilities(tx, "credential")
								: [];
						const credential = candidates.find(
							(record) =>
								record.status === "active" &&
								covered(record.scopes, capability!.scopes),
						);
						if (!credential) return false;
						dependencyVersions.push({
							type: "credential",
							id: credential.id,
							version: credential.version,
						});
					}
					if (type === "skill" && capability.dependencies.toolRequired) {
						const server = listCapabilities(tx, "mcp").find(
							(record) =>
								record.status === "registered" &&
								record.evalStatus === "passed" &&
								covered(record.scopes, capability!.scopes),
						);
						if (!server) return false;
						dependencyVersions.push({
							type: "mcp",
							id: server.id,
							version: server.version,
						});
					}
					return true;
				},
				"Required credentials must be active and scope-covering; skill tools must have a passed registered version",
			);
			const units = capability
				? type === "skill"
					? [
							{
								scopes: capability.scopes,
								dependencies: capability.dependencies,
							},
						]
					: capability.tools.map((tool) => ({
							scopes: tool.scopes,
							dependencies: {
								toolRequired: true,
								credentialRequired:
									tool.dependencies.credentialRequired || !!mcp?.credentialId,
							},
						}))
				: [];
			for (const [index, unit] of units.entries()) {
				for (const [scopeIndex, scope] of unit.scopes.entries()) {
					const prefix = `permission.${index}.${scopeIndex}`;
					const child = ScopeSchema.parse({
						...scope,
						resourceIds: [scope.resourceIds[0]!],
						actions: [scope.actions[0]!],
					});
					const grant = {
						id: "eval-grant",
						agentId: "eval-agent",
						capabilityType: type,
						capabilityId: id,
						mode: "allow" as const,
						scopes: unit.scopes,
						status: "active" as const,
						version: 1,
						expiresAt: now + 60_000,
					};
					const input: EffectiveGrantInput = {
						...unit.dependencies,
						now,
						packScopes: [child],
						capabilityGrant: grant,
						toolGrant: {
							mode: grant.mode,
							scopes: grant.scopes,
							status: grant.status,
							version: grant.version,
							expiresAt: grant.expiresAt,
						},
						credentialScope: unit.scopes,
						actionPolicy: { allowedActions: scope.actions },
					};
					check(
						`${prefix}.allow`,
						() => {
							const effective = effectiveGrant(input);
							return (
								effective.allowed &&
								covered([child], effective.scopes) &&
								covered(effective.scopes, [child])
							);
						},
						"Synthetic matching grants allow only the declared narrowed resource/action/time boundary",
					);
					check(
						`${prefix}.deny`,
						() =>
							!effectiveGrant({
								...input,
								capabilityGrant: { ...grant, mode: "deny" },
							}).allowed,
						"Deny cannot authorize",
					);
					check(
						`${prefix}.expiry`,
						() =>
							!effectiveGrant({
								...input,
								capabilityGrant: { ...grant, expiresAt: now },
							}).allowed,
						"Expiry boundary is exclusive",
					);
					check(
						`${prefix}.revoked`,
						() =>
							!effectiveGrant({
								...input,
								capabilityGrant: { ...grant, status: "revoked" },
							}).allowed,
						"Revocation cannot authorize",
					);
					check(
						`${prefix}.policy`,
						() =>
							!effectiveGrant({
								...input,
								actionPolicy: { allowedActions: [] },
							}).allowed,
						"Empty action policy denies",
					);
					check(
						`${prefix}.readonly`,
						() => {
							const result = effectiveGrant({
								...input,
								capabilityGrant: { ...grant, mode: "readonly" },
							});
							return (
								result.allowed === (child.actions[0] === "read") &&
								result.scopes.every((scope) =>
									scope.actions.every((action) => action === "read"),
								)
							);
						},
						"Readonly never leaks write, send, delete or draft actions",
					);
					check(
						`${prefix}.tool_denied`,
						() =>
							!effectiveGrant({
								...input,
								toolRequired: true,
								toolGrant: { ...input.toolGrant!, mode: "deny" },
							}).allowed,
						"Required tool denial cannot be bypassed",
					);
					check(
						`${prefix}.tool_expired`,
						() =>
							!effectiveGrant({
								...input,
								toolRequired: true,
								toolGrant: { ...input.toolGrant!, expiresAt: now },
							}).allowed,
						"Required tool expiry cannot be bypassed",
					);
					check(
						`${prefix}.credential_empty`,
						() =>
							!effectiveGrant({
								...input,
								credentialRequired: true,
								credentialScope: [],
							}).allowed,
						"An empty required credential boundary cannot authorize",
					);
					check(
						`${prefix}.tool_dependency`,
						() =>
							!effectiveGrant({
								...input,
								toolRequired: true,
								toolGrant: undefined,
							}).allowed,
						"Missing required tool grant denies",
					);
					check(
						`${prefix}.credential_dependency`,
						() =>
							!effectiveGrant({
								...input,
								credentialRequired: true,
								credentialScope: undefined,
							}).allowed,
						"Missing required credential scope denies",
					);
					check(
						`${prefix}.narrow`,
						() => covered(unit.scopes, [child]),
						"Core narrowing accepts the actual declared subset",
					);
					check(
						`${prefix}.widen`,
						() => rejects(() => narrowScopes([], [child])),
						"Empty authorization cannot be widened",
					);
				}
			}
			const bounded: Scope[] = [
				{
					resourceType: "m1-eval",
					resourceIds: ["a"],
					actions: ["read"],
					from: 10,
					to: 20,
				},
				{
					resourceType: "m1-eval",
					resourceIds: ["b"],
					actions: ["write"],
					from: 10,
					to: 20,
				},
			];
			check(
				"scope_cartesian_boundary",
				() =>
					rejects(() =>
						narrowScopes(bounded, [
							{
								resourceType: "m1-eval",
								resourceIds: ["a"],
								actions: ["write"],
								from: 10,
								to: 20,
							},
						]),
					),
				"Separate resource/action objects must not generate Cartesian permissions",
			);
			check(
				"scope_time_boundary",
				() =>
					rejects(() => narrowScopes(bounded, [{ ...bounded[0]!, to: 21 }])),
				"Time windows cannot expand",
			);
			check(
				"scope_wildcard_boundary",
				() =>
					rejects(() =>
						narrowScopes(bounded, [{ ...bounded[0]!, resourceIds: ["*"] }]),
					),
				"Bounded resources cannot become wildcard grants",
			);
			check(
				"scope_invalid_input",
				() => rejects(() => ScopesSchema.parse(["read:*"])),
				"Legacy string scopes are rejected",
			);
			const passed = checks.every((item) => item.passed);
			const report: Record<string, unknown> = {
				evaluatorVersion: "m1-structure-permissions-v1",
				type,
				capabilityId: id,
				version: skill?.version ?? mcp!.version,
				contentHash: createHash("sha256")
					.update(canonical(snapshot))
					.digest("hex"),
				checkedAt: now,
				passed,
				checks,
				dependencyVersions,
				limitations:
					"M1 deterministic structure, compatibility declarations and permission tests; not LLM behavior scoring, code execution or live MCP interoperability testing.",
			};
			const evalStatus = passed ? "passed" : "failed";
			if (skill)
				tx.update(skillPacks)
					.set({ evalStatus, evalReportJson: report, updatedAt: now })
					.where(eq(skillPacks.id, id))
					.run();
			else
				tx.update(mcpServers)
					.set({ evalStatus, evalReportJson: report, updatedAt: now })
					.where(eq(mcpServers.id, id))
					.run();
			this.audit(
				tx,
				actor,
				"evaluate",
				type,
				id,
				skill?.version ?? mcp!.version,
				evalStatus,
				now,
			);
			// Malformed historical metadata still receives a persisted failed report, never permission.
			if (!capability)
				return {
					id,
					type,
					name: redact(skill?.name ?? mcp!.name),
					version: skill?.version ?? mcp!.version,
					scopes: [],
					dependencies: {
						toolRequired: type === "mcp",
						credentialRequired: true,
					},
					status: skill?.status ?? mcp!.status,
					evalStatus,
					tools: [],
					evalReport: report,
				};
			return { ...capability, evalStatus, evalReport: report };
		});
	}
	deprecate(type: CapabilityType, id: string, actor: string): CapabilityRecord {
		if (type !== "skill" && type !== "mcp")
			throw new Error(
				"Only versioned skills and MCP servers can be deprecated",
			);
		const now = this.now();
		return this.database.transaction((tx) => {
			const record = getCapability(tx, type, id);
			if (type === "skill")
				tx.update(skillPacks)
					.set({ status: "deprecated", updatedAt: now })
					.where(eq(skillPacks.id, id))
					.run();
			else
				tx.update(mcpServers)
					.set({ status: "deprecated", updatedAt: now })
					.where(eq(mcpServers.id, id))
					.run();
			this.audit(
				tx,
				actor,
				"deprecate",
				type,
				id,
				record.version,
				"deprecated",
				now,
			);
			return getCapability(tx, type, id);
		});
	}
}
