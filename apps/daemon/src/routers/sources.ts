import { scopesSchema } from "@ctxmoor/core";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { createCredentialBroker } from "../broker/credential-broker";
import {
	detectKnowledgeProviders,
	type KnowledgeBaseProvider,
} from "../services/knowledge-adapters";
import {
	defaultBailianQueries,
	discoverKnowledgeTargets,
	normalizeKnowledgeBaseConfig,
} from "../services/knowledge-discovery";
import { discoverLocalTree } from "../services/local-discovery";
import {
	assertFetchableUrl,
	parseCookiePayload,
	SourceService,
} from "../services/source-service";
import { type DaemonContext, domainProcedure, router } from "../trpc/init";

const sourceIdInput = z.object({ id: z.string().min(1) });

const localInput = z.object({
	name: z.string().min(1).max(120),
	path: z.string().min(1),
	extensions: z.array(z.string().min(1)).optional(),
	scopes: scopesSchema.min(1),
});

const cookieInput = z.object({
	name: z.string().min(1).max(120),
	url: z.string().url(),
	scopes: scopesSchema.min(1),
	/** Raw cookie export: JSON array, Netscape cookies.txt, or `a=b; c=d`. */
	cookies: z.string().min(1),
	headers: z.record(z.string(), z.string()).optional(),
	ttlSeconds: z
		.number()
		.int()
		.positive()
		.max(86400 * 30)
		.optional(),
});

const knowledgeProviderSchema = z.enum([
	"obsidian",
	"dingtalk_doc",
	"feishu_doc",
	"qmind",
	"bailian",
	"ima",
]) satisfies z.ZodType<KnowledgeBaseProvider>;

const knowledgeBaseInput = z.object({
	name: z.string().min(1).max(120),
	provider: knowledgeProviderSchema,
	path: z.string().min(1).optional(),
	extensions: z.array(z.string().min(1)).optional(),
	workspaceId: z.string().min(1).optional(),
	folderId: z.string().min(1).optional(),
	maxDocs: z.number().int().min(1).max(50).optional(),
	command: z.string().min(1).optional(),
	args: z.array(z.string()).optional(),
	notebookId: z.string().min(1).optional(),
	endpoint: z.string().url().optional(),
	agentId: z.string().min(1).optional(),
	queries: z.array(z.string().min(1)).max(20).optional(),
	apiKeyEnv: z.string().min(1).optional(),
	scopes: scopesSchema.min(1),
});

function service(ctx: DaemonContext): SourceService {
	return new SourceService({
		db: ctx.db,
		cipher: ctx.contentCipher,
		sqlite: ctx.sqlite,
	});
}

function broker(ctx: DaemonContext) {
	if (!ctx.secrets) {
		throw new TRPCError({
			code: "PRECONDITION_FAILED",
			message: "KEYCHAIN_UNAVAILABLE",
		});
	}
	return createCredentialBroker({ db: ctx.db, store: ctx.secrets });
}

/** Deleting a source must not leave its cookie secret behind in Keychain. */
function revokeSourceCredential(ctx: DaemonContext, sourceId: string): void {
	const source = new SourceService({ db: ctx.db }).get(sourceId);
	if (source.credentialId) {
		broker(ctx).revoke(source.credentialId);
	}
}

export const sourcesRouter = router({
	list: domainProcedure
		.input(z.object({ includeDeleted: z.boolean().optional() }).optional())
		.query(({ ctx, input }) =>
			service(ctx).list(input?.includeDeleted === true),
		),

	/** Metadata-only discovery of Desktop / Documents / Downloads. */
	discoverLocal: domainProcedure.query(() => discoverLocalTree()),

	get: domainProcedure
		.input(sourceIdInput)
		.query(({ ctx, input }) => service(ctx).getDto(input.id)),

	documents: domainProcedure
		.input(
			sourceIdInput.extend({
				includeContent: z.boolean().optional(),
			}),
		)
		.query(({ ctx, input }) =>
			service(ctx)
				.documents(input.id)
				.map((document) =>
					input.includeContent ? document : { ...document, content: "" },
				),
		),

	createLocal: domainProcedure.input(localInput).mutation(({ ctx, input }) =>
		service(ctx).create({
			kind: "local_file",
			name: input.name,
			config: { path: input.path, extensions: input.extensions },
			scopes: input.scopes,
		}),
	),

	/** Readiness of the six knowledge-base adapters; never reads content. */
	knowledgeProviders: domainProcedure.query(() => detectKnowledgeProviders()),

	/** Auto-discovered vaults, wiki spaces and provider defaults. */
	knowledgeDiscovery: domainProcedure.query(({ ctx }) =>
		discoverKnowledgeTargets({ db: ctx.db }),
	),

	createKnowledgeBase: domainProcedure
		.input(knowledgeBaseInput)
		.mutation(({ ctx, input }) => {
			const { name, scopes, ...config } = input;
			const normalized = normalizeKnowledgeBaseConfig(config, {
				queries: defaultBailianQueries(ctx.db),
			});
			return service(ctx).create({
				kind: "knowledge_base",
				name,
				config: normalized,
				scopes,
			});
		}),

	createCookie: domainProcedure
		.input(cookieInput)
		.mutation(({ ctx, input }) => {
			assertFetchableUrl(input.url);
			const parsed = parseCookiePayload(input.cookies);
			const host = new URL(input.url).hostname
				.toLowerCase()
				.replace(/[^a-z0-9._-]/g, "-");
			const credential = broker(ctx).create({
				provider: `cookie.${host}`.slice(0, 64),
				secret: parsed.header,
				scopes: input.scopes,
				ttlSeconds: input.ttlSeconds ?? 86400,
			});
			return service(ctx).create({
				kind: "cookie_http",
				name: input.name,
				config: {
					url: input.url,
					headers: input.headers,
				},
				scopes: input.scopes,
				credentialId: credential.id,
			});
		}),

	sync: domainProcedure
		.input(sourceIdInput)
		.mutation(async ({ ctx, input }) => {
			const sources = service(ctx);
			const source = sources.get(input.id);
			let cookieHeader: string | null = null;
			if (source.kind === "cookie_http") {
				if (!source.credentialId) {
					throw new TRPCError({
						code: "PRECONDITION_FAILED",
						message: "SOURCE_SYNC_FAILED",
					});
				}
				cookieHeader = broker(ctx).getSecret(source.credentialId);
				if (!cookieHeader) {
					throw new TRPCError({
						code: "PRECONDITION_FAILED",
						message: "CREDENTIAL_REVOKED",
					});
				}
			}
			return sources.sync(input.id, { cookieHeader });
		}),

	pause: domainProcedure
		.input(sourceIdInput)
		.mutation(({ ctx, input }) => service(ctx).setStatus(input.id, "paused")),

	resume: domainProcedure
		.input(sourceIdInput)
		.mutation(({ ctx, input }) => service(ctx).setStatus(input.id, "active")),

	/** Soft delete: hides the source, revokes grants, keeps ciphertext. */
	delete: domainProcedure.input(sourceIdInput).mutation(({ ctx, input }) => {
		revokeSourceCredential(ctx, input.id);
		return service(ctx).delete(input.id);
	}),

	/** Physical purge after soft delete: ciphertext and rows are removed. */
	purge: domainProcedure.input(sourceIdInput).mutation(({ ctx, input }) => {
		const source = service(ctx).get(input.id);
		if (source.status !== "deleted") {
			// Purge only accepts quarantined sources; do not revoke the secret
			// before that precondition is known to hold.
			return service(ctx).purge(input.id);
		}
		revokeSourceCredential(ctx, input.id);
		return service(ctx).purge(input.id);
	}),

	versions: domainProcedure
		.input(
			sourceIdInput.extend({
				path: z.string().min(1).optional(),
			}),
		)
		.query(({ ctx, input }) => service(ctx).versions(input.id, input.path)),

	versionContent: domainProcedure
		.input(z.object({ versionId: z.string().min(1) }))
		.query(({ ctx, input }) => service(ctx).versionContent(input.versionId)),

	restoreVersion: domainProcedure
		.input(
			sourceIdInput.extend({
				versionId: z.string().min(1),
			}),
		)
		.mutation(({ ctx, input }) =>
			service(ctx).restoreVersion(input.id, input.versionId),
		),
});
