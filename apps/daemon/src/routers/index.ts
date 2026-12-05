import {
	AgentKindSchema,
	CapabilityDependenciesSchema,
	CapabilityTypeSchema,
	GrantModeSchema,
	redact,
	ScopeActionSchema,
	ScopesSchema,
} from "@ctxmoor/core";
import { PRODUCT_VERSION } from "@ctxmoor/core/version.generated";
import { initTRPC, TRPCError } from "@trpc/server";
import { z } from "zod";
import type { OwnerAuthService } from "../auth/owner";
import { AuthError, type AuthSession } from "../auth/session";
import type { DaemonDatabase } from "../db";
import type { Services } from "../services";
import { listCapabilities } from "../services/registry";

export type DaemonContext = {
	database: DaemonDatabase;
	ownerAuth?: OwnerAuthService;
	session?: AuthSession | null;
	services?: Services;
	afterBind?: (userId: string) => Promise<void> | void;
};
const t = initTRPC.context<DaemonContext>().create({
	isDev: false,
	errorFormatter({ shape, error }) {
		return { ...shape, message: redact(error.message) };
	},
});
function failure(error: unknown): never {
	if (error instanceof TRPCError) throw error;
	if (error instanceof AuthError) {
		throw new TRPCError({
			code:
				error.code === "OWNER_REQUIRED"
					? "FORBIDDEN"
					: error.code === "AUTH_UNAVAILABLE"
						? "INTERNAL_SERVER_ERROR"
						: "UNAUTHORIZED",
			message: error.message,
		});
	}
	throw new TRPCError({
		code: "BAD_REQUEST",
		message:
			error instanceof Error ? redact(error.message) : "Operation refused",
	});
}
async function run<T>(operation: () => T | Promise<T>): Promise<T> {
	try {
		return await operation();
	} catch (error) {
		return failure(error);
	}
}
function services(context: DaemonContext): Services {
	if (!context.services)
		throw new TRPCError({
			code: "INTERNAL_SERVER_ERROR",
			message: "Services unavailable",
		});
	return context.services;
}
const sessionProcedure = t.procedure.use(({ ctx, next }) => {
	try {
		if (!ctx.ownerAuth)
			throw new TRPCError({
				code: "UNAUTHORIZED",
				message: "Owner authentication is not configured",
			});
		ctx.ownerAuth.status(ctx.session ?? null);
		return next({
			ctx: {
				...ctx,
				ownerAuth: ctx.ownerAuth,
				session: ctx.session as AuthSession,
			},
		});
	} catch (error) {
		return failure(error);
	}
});
const ownerProcedure = sessionProcedure.use(({ ctx, next }) => {
	try {
		return next({
			ctx: { ...ctx, owner: ctx.ownerAuth.requireOwner(ctx.session) },
		});
	} catch (error) {
		return failure(error);
	}
});
const Id = z.object({ id: z.string().min(1) }).strict();
const Tool = z
	.object({
		name: z.string().min(1),
		scopes: ScopesSchema,
		dependencies: CapabilityDependenciesSchema,
	})
	.strict();
const ToolGrant = z
	.object({
		serverId: z.string().min(1),
		toolName: z.string().min(1),
		mode: GrantModeSchema,
		scopes: ScopesSchema,
		expiresAt: z.number().int(),
	})
	.strict();
const GrantInput = z
	.object({
		agentId: z.string().min(1),
		capabilityType: CapabilityTypeSchema,
		capabilityId: z.string().min(1),
		mode: GrantModeSchema,
		scopes: ScopesSchema,
		expiresAt: z.number().int(),
		toolGrants: z.array(ToolGrant).optional(),
		confirmExpansion: z.boolean().optional(),
	})
	.strict();
const SkillInput = z
	.object({
		name: z.string().min(1),
		version: z.string().min(1),
		sourcePath: z.string().min(1),
		compatibleAgents: z.array(AgentKindSchema),
		manifest: z
			.object({
				description: z.string().optional(),
				scopes: ScopesSchema,
				dependencies: CapabilityDependenciesSchema,
			})
			.strict(),
	})
	.strict();
const McpInput = z
	.object({
		name: z.string().min(1),
		version: z.string().min(1),
		transport: z.enum(["stdio", "http"]),
		endpoint: z.string().optional(),
		command: z
			.object({
				command: z.string(),
				args: z.array(z.string()),
				envNames: z.array(z.string()).optional(),
			})
			.strict()
			.optional(),
		tools: z.array(Tool),
		credentialId: z.string().optional(),
	})
	.strict();
const Evaluate = z
	.object({ type: z.enum(["skill", "mcp"]), id: z.string().min(1) })
	.strict();
const PackInput = z
	.object({
		task: z.string().min(1),
		persona: z.string().min(1),
		scopes: ScopesSchema,
		capabilityRefs: z.array(
			z
				.object({
					type: CapabilityTypeSchema,
					id: z.string().min(1),
					version: z.union([z.string().min(1), z.number().int().positive()]),
				})
				.strict(),
		),
		grantIds: z.array(z.string().min(1)),
		allowedActions: z.array(ScopeActionSchema),
		ttlSeconds: z.number().int().optional(),
		tokenBudget: z.number().int().optional(),
		taskId: z.string().optional(),
	})
	.strict();
const AuditQuery = z
	.object({
		traceId: z.string().optional(),
		taskId: z.string().optional(),
		packId: z.string().optional(),
		actor: z.string().optional(),
		kind: z.enum(["load", "cite", "call", "deny", "writeback"]).optional(),
		result: z
			.enum(["allowed", "denied", "succeeded", "failed", "unknown"])
			.optional(),
		from: z.number().int().optional(),
		to: z.number().int().optional(),
		limit: z.number().int().min(1).max(1000).optional(),
	})
	.strict()
	.default({});

export const daemonRouter = t.router({
	system: t.router({
		status: ownerProcedure.query(() => ({ version: PRODUCT_VERSION })),
	}),
	owner: t.router({
		status: sessionProcedure.query(({ ctx }) =>
			ctx.ownerAuth.status(ctx.session),
		),
		bind: sessionProcedure
			.input(z.object({ code: z.string().min(1) }).strict())
			.mutation(({ ctx, input }) =>
				run(async () => {
					const status = ctx.ownerAuth.bind(ctx.session, input.code);
					await ctx.afterBind?.(ctx.session.userId);
					return status;
				}),
			),
	}),
	scan: t.router({
		start: ownerProcedure.mutation(({ ctx }) =>
			run(() => services(ctx).scan.start()),
		),
		result: ownerProcedure
			.input(Id)
			.query(({ ctx, input }) => run(() => services(ctx).scan.get(input.id))),
		latest: ownerProcedure.query(({ ctx }) =>
			run(() => services(ctx).scan.latest()),
		),
	}),
	capabilities: t.router({
		list: ownerProcedure
			.input(
				z
					.object({ type: CapabilityTypeSchema.optional() })
					.strict()
					.default({}),
			)
			.query(({ ctx, input }) =>
				run(() => listCapabilities(ctx.database, input.type)),
			),
		registerSkill: ownerProcedure
			.input(SkillInput)
			.mutation(({ ctx, input }) =>
				run(() =>
					services(ctx).registry.registerSkill(input, ctx.owner.userId),
				),
			),
		registerMcp: ownerProcedure
			.input(McpInput)
			.mutation(({ ctx, input }) =>
				run(() => services(ctx).registry.registerMcp(input, ctx.owner.userId)),
			),
		evaluate: ownerProcedure
			.input(Evaluate)
			.mutation(({ ctx, input }) =>
				run(() =>
					services(ctx).registry.evaluate(
						input.type,
						input.id,
						ctx.owner.userId,
					),
				),
			),
		deprecate: ownerProcedure
			.input(Evaluate)
			.mutation(({ ctx, input }) =>
				run(() =>
					services(ctx).registry.deprecate(
						input.type,
						input.id,
						ctx.owner.userId,
					),
				),
			),
	}),
	grants: t.router({
		matrix: ownerProcedure.query(({ ctx }) =>
			run(() => services(ctx).grants.matrix()),
		),
		list: ownerProcedure
			.input(z.object({ agentId: z.string().optional() }).strict().default({}))
			.query(({ ctx, input }) =>
				run(() => services(ctx).grants.list(input.agentId)),
			),
		diff: ownerProcedure
			.input(GrantInput)
			.query(({ ctx, input }) => run(() => services(ctx).grants.diff(input))),
		upsert: ownerProcedure
			.input(GrantInput)
			.mutation(({ ctx, input }) =>
				run(() => services(ctx).grants.upsert(input, ctx.owner.userId)),
			),
		revoke: ownerProcedure
			.input(Id)
			.mutation(({ ctx, input }) =>
				run(() => services(ctx).grants.revoke(input.id, ctx.owner.userId)),
			),
	}),
	credentials: t.router({
		list: ownerProcedure.query(({ ctx }) =>
			run(() => services(ctx).credentials.list()),
		),
		create: ownerProcedure
			.input(
				z
					.object({
						provider: z.string().min(1),
						scopes: ScopesSchema,
						ttlSeconds: z.number().int(),
						secret: z.string().min(1),
					})
					.strict(),
			)
			.mutation(({ ctx, input }) =>
				run(() => services(ctx).credentials.create(input, ctx.owner.userId)),
			),
		rotate: ownerProcedure
			.input(
				z.object({ id: z.string().min(1), secret: z.string().min(1) }).strict(),
			)
			.mutation(({ ctx, input }) =>
				run(() =>
					services(ctx).credentials.rotate(
						input.id,
						input.secret,
						ctx.owner.userId,
					),
				),
			),
		revoke: ownerProcedure
			.input(Id)
			.mutation(({ ctx, input }) =>
				run(() => services(ctx).credentials.revoke(input.id, ctx.owner.userId)),
			),
	}),
	agents: t.router({
		list: ownerProcedure.query(({ ctx }) => services(ctx).agents.list()),
		register: ownerProcedure
			.input(
				z
					.object({
						kind: AgentKindSchema,
						name: z.string().min(1),
						version: z.string().optional(),
						configPath: z.string().optional(),
					})
					.strict(),
			)
			.mutation(({ ctx, input }) =>
				run(() => services(ctx).agents.register(input, ctx.owner.userId)),
			),
		issueKey: ownerProcedure
			.input(Id)
			.mutation(({ ctx, input }) =>
				run(() => services(ctx).agents.issueKey(input.id, ctx.owner.userId)),
			),
		pause: ownerProcedure
			.input(Id)
			.mutation(({ ctx, input }) =>
				run(() => services(ctx).agents.pause(input.id, ctx.owner.userId)),
			),
		resume: ownerProcedure
			.input(Id)
			.mutation(({ ctx, input }) =>
				run(() => services(ctx).agents.resume(input.id, ctx.owner.userId)),
			),
		revokeKey: ownerProcedure
			.input(Id)
			.mutation(({ ctx, input }) =>
				run(() => services(ctx).agents.revokeKey(input.id, ctx.owner.userId)),
			),
	}),
	packs: t.router({
		list: ownerProcedure.query(({ ctx }) =>
			run(() => services(ctx).packs.list()),
		),
		create: ownerProcedure
			.input(PackInput)
			.mutation(({ ctx, input }) =>
				run(() => services(ctx).packs.create(input, ctx.owner.userId)),
			),
		get: ownerProcedure
			.input(Id)
			.query(({ ctx, input }) => run(() => services(ctx).packs.get(input.id))),
		preview: ownerProcedure
			.input(Id.extend({ agentId: z.string().optional() }))
			.mutation(({ ctx, input }) =>
				run(() => services(ctx).packs.preview(input.id, input.agentId)),
			),
		activate: ownerProcedure
			.input(Id.extend({ expectedFingerprint: z.string().length(64) }))
			.mutation(({ ctx, input }) =>
				run(
					() =>
						services(ctx).packs.activate(
							input.id,
							input.expectedFingerprint,
							ctx.owner.userId,
						).pack,
				),
			),
		revoke: ownerProcedure
			.input(Id)
			.mutation(({ ctx, input }) =>
				run(() => services(ctx).packs.revoke(input.id, ctx.owner.userId)),
			),
	}),
	leases: t.router({
		list: ownerProcedure
			.input(
				z
					.object({
						agentId: z.string().optional(),
						packId: z.string().optional(),
						status: z
							.enum(["issued", "active", "expired", "revoked"])
							.optional(),
					})
					.strict()
					.default({}),
			)
			.query(({ ctx, input }) => run(() => services(ctx).leases.list(input))),
		issue: ownerProcedure
			.input(
				z
					.object({
						packId: z.string().min(1),
						agentId: z.string().min(1),
						ttlSeconds: z.number().int().optional(),
					})
					.strict(),
			)
			.mutation(({ ctx, input }) =>
				run(() => services(ctx).leases.issue(input, ctx.owner.userId)),
			),
		revoke: ownerProcedure
			.input(Id)
			.mutation(({ ctx, input }) =>
				run(() => services(ctx).leases.revoke(input.id, ctx.owner.userId)),
			),
	}),
	actions: t.router({
		list: ownerProcedure.query(({ ctx }) => services(ctx).actions.list()),
		get: ownerProcedure
			.input(Id)
			.query(({ ctx, input }) =>
				run(() => services(ctx).actions.get(input.id)),
			),
		create: ownerProcedure
			.input(
				z
					.object({
						agentId: z.string(),
						capabilityType: CapabilityTypeSchema,
						capabilityId: z.string(),
						mode: GrantModeSchema,
						scopes: ScopesSchema,
						expiresAt: z.number().int(),
						reason: z.string().optional(),
						idempotencyKey: z.string().optional(),
					})
					.strict(),
			)
			.mutation(({ ctx, input }) =>
				run(() => services(ctx).actions.create(input, ctx.owner.userId)),
			),
		decide: ownerProcedure
			.input(
				Id.extend({
					decision: z.enum(["approved", "rejected"]),
					expectedHash: z.string().length(64),
				}),
			)
			.mutation(({ ctx, input }) =>
				run(() =>
					services(ctx).actions.decide(
						input.id,
						input.decision,
						input.expectedHash,
						ctx.owner.userId,
					),
				),
			),
		revoke: ownerProcedure
			.input(Id)
			.mutation(({ ctx, input }) =>
				run(() => services(ctx).actions.revoke(input.id, ctx.owner.userId)),
			),
	}),
	audit: t.router({
		query: ownerProcedure
			.input(AuditQuery)
			.query(({ ctx, input }) => run(() => services(ctx).audit.query(input))),
		replay: ownerProcedure
			.input(z.object({ traceId: z.string().min(1) }).strict())
			.query(({ ctx, input }) =>
				run(() => services(ctx).audit.replay(input.traceId)),
			),
		stats: ownerProcedure.query(({ ctx }) => services(ctx).audit.stats()),
	}),
	personalTokens: t.router({
		list: ownerProcedure.query(({ ctx }) =>
			services(ctx).personalTokens.list(ctx.owner.userId),
		),
		create: ownerProcedure
			.input(
				z
					.object({
						name: z.string().min(1),
						scopes: ScopesSchema,
						ttlSeconds: z.number().int().optional(),
					})
					.strict(),
			)
			.mutation(({ ctx, input }) =>
				run(() => services(ctx).personalTokens.create(input, ctx.owner.userId)),
			),
		revoke: ownerProcedure
			.input(Id)
			.mutation(({ ctx, input }) =>
				run(() =>
					services(ctx).personalTokens.revoke(input.id, ctx.owner.userId),
				),
			),
		revokeAll: ownerProcedure.mutation(({ ctx }) =>
			run(() => services(ctx).personalTokens.revokeAll(ctx.owner.userId)),
		),
	}),
	console: t.router({
		snapshot: ownerProcedure.query(({ ctx }) => {
			const value = services(ctx);
			return {
				owner: ctx.ownerAuth.status(ctx.session),
				scan: value.scan.latest(),
				agents: value.agents.list(),
				capabilities: listCapabilities(ctx.database),
				credentials: value.credentials.list(),
				matrix: value.grants.matrix(),
				grants: value.grants.list(),
				packs: value.packs.list(),
				leases: value.leases.list(),
				actions: value.actions.list(),
				audit: value.audit.query({ limit: 100 }),
				stats: value.audit.stats(),
			};
		}),
	}),
});
export type DaemonRouter = typeof daemonRouter;
