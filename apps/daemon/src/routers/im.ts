import type { Scope } from "@ctxmoor/core";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { createCredentialBroker } from "../broker/credential-broker";
import { parseObject } from "../db/json";
import type { ImChannelProvider } from "../db/schema";
import { createId } from "../ids";
import { detectImClients } from "../services/im-discovery";
import {
	ImService,
	isBridgeProvider,
	probeImChannel,
} from "../services/im-service";
import { type DaemonContext, domainProcedure, router } from "../trpc/init";

const idInput = z.object({ id: z.string().min(1) });

const common = {
	id: z.string().min(1).optional(),
	name: z.string().min(1).max(120),
};

const wechatOfficialSecrets = z.object({
	appSecret: z.string().min(1).max(512),
	token: z.string().max(512).optional(),
	encodingAesKey: z.string().max(512).optional(),
});

const wechatWorkSecrets = z.object({
	corpSecret: z.string().min(1).max(512),
	token: z.string().max(512).optional(),
	encodingAesKey: z.string().max(512).optional(),
});

const dingtalkSecrets = z.object({
	appSecret: z.string().min(1).max(512),
	signSecret: z.string().max(512).optional(),
});

const feishuSecrets = z.object({
	appSecret: z.string().min(1).max(512),
	verificationToken: z.string().max(512).optional(),
	encryptKey: z.string().max(512).optional(),
});

const upsertInput = z.discriminatedUnion("provider", [
	z.object({
		...common,
		provider: z.literal("dingtalk_dws"),
		config: z.object({ cliPath: z.string().min(1).max(512).optional() }),
		secrets: z.undefined().optional(),
	}),
	z.object({
		...common,
		provider: z.literal("feishu_cli"),
		config: z.object({ command: z.string().min(1).max(512).optional() }),
		secrets: z.undefined().optional(),
	}),
	z.object({
		...common,
		provider: z.literal("wechat_linux"),
		config: z.object({ container: z.string().min(1).max(256) }),
		secrets: z.undefined().optional(),
	}),
	z.object({
		...common,
		provider: z.literal("wechat_official"),
		config: z.object({ appId: z.string().min(1).max(128) }),
		secrets: wechatOfficialSecrets.optional(),
	}),
	z.object({
		...common,
		provider: z.literal("wechat_work"),
		config: z.object({
			corpId: z.string().min(1).max(128),
			agentId: z.string().max(64).optional(),
		}),
		secrets: wechatWorkSecrets.optional(),
	}),
	z.object({
		...common,
		provider: z.literal("dingtalk"),
		config: z.object({
			appKey: z.string().min(1).max(128),
			robotCode: z.string().max(128).optional(),
			webhook: z.string().url().max(512).optional(),
		}),
		secrets: dingtalkSecrets.optional(),
	}),
	z.object({
		...common,
		provider: z.literal("feishu"),
		config: z.object({ appId: z.string().min(1).max(128) }),
		secrets: feishuSecrets.optional(),
	}),
]);

function service(ctx: DaemonContext): ImService {
	return new ImService({ db: ctx.db });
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

function imScope(provider: ImChannelProvider): Scope {
	return `source:im:${provider.replaceAll("_", "-")}`;
}

function compactSecrets(
	secrets: Record<string, string | undefined>,
): Record<string, string> {
	return Object.fromEntries(
		Object.entries(secrets).filter(
			(entry): entry is [string, string] =>
				typeof entry[1] === "string" && entry[1].trim().length > 0,
		),
	);
}

export const imRouter = router({
	list: domainProcedure.query(({ ctx }) => service(ctx).list()),

	/** Metadata-only scan of installed IM clients and local bridges. */
	detect: domainProcedure.query(() => detectImClients()),

	upsert: domainProcedure.input(upsertInput).mutation(({ ctx, input }) => {
		const channels = service(ctx);
		const secrets = input.secrets
			? compactSecrets(
					input.secrets as unknown as Record<string, string | undefined>,
				)
			: null;
		const store = secrets ? broker(ctx) : null;

		if (!input.id) {
			if (!isBridgeProvider(input.provider) && (!store || !secrets)) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message: "MISSING_SECRETS",
				});
			}
			if (secrets && store) {
				const credential = store.create({
					provider: `im.${input.provider}`,
					secret: JSON.stringify(secrets),
					scopes: [imScope(input.provider)],
					ttlSeconds: 365 * 24 * 3600,
				});
				try {
					return channels.create({
						id: createId("im"),
						provider: input.provider,
						name: input.name.trim(),
						config: input.config,
						credentialId: credential.id,
					});
				} catch (cause) {
					store.revoke(credential.id);
					throw cause;
				}
			}
			return channels.create({
				id: createId("im"),
				provider: input.provider,
				name: input.name.trim(),
				config: input.config,
				credentialId: null,
			});
		}

		const existing = channels.get(input.id);
		if (existing.provider !== input.provider) {
			throw new TRPCError({
				code: "BAD_REQUEST",
				message: "PROVIDER_MISMATCH",
			});
		}
		let credentialId: string | undefined;
		if (secrets) {
			if (!store) {
				throw new TRPCError({
					code: "PRECONDITION_FAILED",
					message: "KEYCHAIN_UNAVAILABLE",
				});
			}
			const secret = JSON.stringify(secrets);
			credentialId = existing.credentialId
				? store.rotate(existing.credentialId, secret).id
				: store.create({
						provider: `im.${input.provider}`,
						secret,
						scopes: [imScope(input.provider)],
						ttlSeconds: 365 * 24 * 3600,
					}).id;
		}
		return channels.update({
			id: input.id,
			name: input.name.trim(),
			config: input.config,
			credentialId,
		});
	}),

	setStatus: domainProcedure
		.input(idInput.extend({ status: z.enum(["active", "paused"]) }))
		.mutation(({ ctx, input }) =>
			service(ctx).setStatus(input.id, input.status),
		),

	test: domainProcedure.input(idInput).mutation(async ({ ctx, input }) => {
		const channels = service(ctx);
		const channel = channels.get(input.id);
		const secrets: Record<string, unknown> = {};
		if (!isBridgeProvider(channel.provider)) {
			if (!channel.credentialId) {
				throw new TRPCError({
					code: "PRECONDITION_FAILED",
					message: "CREDENTIAL_MISSING",
				});
			}
			const raw = broker(ctx).getSecret(channel.credentialId);
			if (!raw) {
				throw new TRPCError({
					code: "PRECONDITION_FAILED",
					message: "CREDENTIAL_REVOKED",
				});
			}
			Object.assign(secrets, parseObject(raw));
		}
		const result = await probeImChannel(
			channel.provider,
			channel.config,
			secrets,
		);
		const updated = channels.recordTest(input.id, result);
		return {
			ok: result.ok,
			message: result.message,
			testedAt: updated.lastTestedAt ?? Date.now(),
		};
	}),

	remove: domainProcedure.input(idInput).mutation(({ ctx, input }) => {
		const channels = service(ctx);
		const channel = channels.get(input.id);
		if (channel.credentialId) {
			broker(ctx).revoke(channel.credentialId);
		}
		channels.delete(input.id);
		return { id: input.id };
	}),
});
