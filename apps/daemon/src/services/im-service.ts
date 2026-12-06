import { eq } from "drizzle-orm";
import type { DaemonDatabase } from "../db/client";
import { parseObject } from "../db/json";
import { type ImChannelProvider, imChannels } from "../db/schema";
import { DomainError } from "../errors";

const PROBE_TIMEOUT_MS = 8_000;

export const IM_PROVIDERS: readonly ImChannelProvider[] = [
	"wechat_official",
	"wechat_work",
	"dingtalk",
	"feishu",
];

export interface ImChannelDto {
	id: string;
	provider: ImChannelProvider;
	name: string;
	/** Public provider config only; secrets never appear here. */
	config: Record<string, unknown>;
	status: "active" | "paused" | "error";
	credentialId: string | null;
	hasSecret: boolean;
	lastTestedAt: number | null;
	lastTestOk: boolean | null;
	lastError: string | null;
	createdAt: number;
	updatedAt: number;
}

export interface ImTestResult {
	ok: boolean;
	message: string;
	testedAt: number;
}

export interface ImServiceOptions {
	db: DaemonDatabase;
	now?: () => number;
	fetchImpl?: typeof fetch;
}

type ChannelRow = typeof imChannels.$inferSelect;

function toDto(row: ChannelRow): ImChannelDto {
	return {
		id: row.id,
		provider: row.provider,
		name: row.name,
		config: parseObject(row.configJson),
		status: row.status,
		credentialId: row.credentialId,
		hasSecret: row.credentialId !== null,
		lastTestedAt: row.lastTestedAt,
		lastTestOk: row.lastTestOk,
		lastError: row.lastError,
		createdAt: row.createdAt,
		updatedAt: row.updatedAt,
	};
}

export class ImService {
	private readonly db: DaemonDatabase;
	private readonly now: () => number;

	constructor(options: ImServiceOptions) {
		this.db = options.db;
		this.now = options.now ?? Date.now;
	}

	list(): ImChannelDto[] {
		return this.db
			.select()
			.from(imChannels)
			.all()
			.sort((a, b) => a.createdAt - b.createdAt)
			.map(toDto);
	}

	get(id: string): ImChannelDto {
		const row = this.db
			.select()
			.from(imChannels)
			.where(eq(imChannels.id, id))
			.get();
		if (!row) {
			throw new DomainError("IM_CHANNEL_NOT_FOUND");
		}
		return toDto(row);
	}

	create(input: {
		id: string;
		provider: ImChannelProvider;
		name: string;
		config: Record<string, unknown>;
		credentialId: string | null;
	}): ImChannelDto {
		if (this.nameTaken(input.name)) {
			throw new DomainError("INVALID_INPUT");
		}
		const at = this.now();
		this.db
			.insert(imChannels)
			.values({
				id: input.id,
				provider: input.provider,
				name: input.name,
				configJson: JSON.stringify(input.config),
				credentialId: input.credentialId,
				status: "active",
				lastTestedAt: null,
				lastTestOk: null,
				lastError: null,
				createdAt: at,
				updatedAt: at,
			})
			.run();
		return this.get(input.id);
	}

	update(input: {
		id: string;
		name: string;
		config: Record<string, unknown>;
		credentialId?: string;
	}): ImChannelDto {
		const current = this.get(input.id);
		if (input.name !== current.name && this.nameTaken(input.name)) {
			throw new DomainError("INVALID_INPUT");
		}
		this.db
			.update(imChannels)
			.set({
				name: input.name,
				configJson: JSON.stringify(input.config),
				...(input.credentialId ? { credentialId: input.credentialId } : {}),
				updatedAt: this.now(),
			})
			.where(eq(imChannels.id, input.id))
			.run();
		return this.get(input.id);
	}

	delete(id: string): ImChannelDto {
		const current = this.get(id);
		this.db.delete(imChannels).where(eq(imChannels.id, id)).run();
		return current;
	}

	setStatus(id: string, status: "active" | "paused"): ImChannelDto {
		this.get(id);
		this.db
			.update(imChannels)
			.set({ status, updatedAt: this.now() })
			.where(eq(imChannels.id, id))
			.run();
		return this.get(id);
	}

	recordTest(
		id: string,
		result: { ok: boolean; message: string },
	): ImChannelDto {
		const current = this.get(id);
		const at = this.now();
		this.db
			.update(imChannels)
			.set({
				status: result.ok
					? current.status === "error"
						? "active"
						: current.status
					: "error",
				lastTestedAt: at,
				lastTestOk: result.ok,
				lastError: result.ok ? null : result.message.slice(0, 240),
				updatedAt: at,
			})
			.where(eq(imChannels.id, id))
			.run();
		return this.get(id);
	}

	private nameTaken(name: string): boolean {
		return this.db
			.select({ id: imChannels.id })
			.from(imChannels)
			.where(eq(imChannels.name, name))
			.get()
			? true
			: false;
	}
}

/** Reads one field from an unknown JSON object without trusting its shape. */
function pick(value: Record<string, unknown>, key: string): string | null {
	const entry = value[key];
	return typeof entry === "string" && entry.length > 0 ? entry : null;
}

interface ProbeResponse {
	ok: boolean;
	message: string;
}

/**
 * Exchanges each provider's own credentials for a token, so a saved channel is
 * verified against the real API before it is trusted. Error text never includes
 * the request URL, which for WeChat carries the app secret as a query param.
 */
export async function probeImProvider(
	provider: ImChannelProvider,
	config: Record<string, unknown>,
	secrets: Record<string, unknown>,
	fetchImpl: typeof fetch = fetch,
): Promise<ProbeResponse> {
	const signal = AbortSignal.timeout(PROBE_TIMEOUT_MS);
	try {
		switch (provider) {
			case "wechat_official": {
				const appId = pick(config, "appId");
				const appSecret = pick(secrets, "appSecret");
				if (!appId || !appSecret) {
					return { ok: false, message: "缺少 AppID 或 AppSecret" };
				}
				const url = new URL("https://api.weixin.qq.com/cgi-bin/token");
				url.searchParams.set("grant_type", "client_credential");
				url.searchParams.set("appid", appId);
				url.searchParams.set("secret", appSecret);
				const body = await readJson(await fetchImpl(url, { signal }));
				if (body && typeof body.access_token === "string") {
					return { ok: true, message: "公众号 access_token 获取成功" };
				}
				return {
					ok: false,
					message: wechatError(body, "公众号凭据校验失败"),
				};
			}
			case "wechat_work": {
				const corpId = pick(config, "corpId");
				const corpSecret = pick(secrets, "corpSecret");
				if (!corpId || !corpSecret) {
					return { ok: false, message: "缺少 CorpID 或 CorpSecret" };
				}
				const url = new URL("https://qyapi.weixin.qq.com/cgi-bin/gettoken");
				url.searchParams.set("corpid", corpId);
				url.searchParams.set("corpsecret", corpSecret);
				const body = await readJson(await fetchImpl(url, { signal }));
				if (body && typeof body.access_token === "string") {
					return { ok: true, message: "企业微信 access_token 获取成功" };
				}
				return {
					ok: false,
					message: wechatError(body, "企业微信凭据校验失败"),
				};
			}
			case "dingtalk": {
				const appKey = pick(config, "appKey");
				const appSecret = pick(secrets, "appSecret");
				if (!appKey || !appSecret) {
					return { ok: false, message: "缺少 AppKey 或 AppSecret" };
				}
				const response = await fetchImpl(
					"https://api.dingtalk.com/v1.0/oauth2/accessToken",
					{
						method: "POST",
						signal,
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ appKey, appSecret }),
					},
				);
				const body = await readJson(response);
				if (body && typeof body.accessToken === "string") {
					return { ok: true, message: "钉钉 access_token 获取成功" };
				}
				return {
					ok: false,
					message:
						pick(body ?? {}, "message") ??
						pick(body ?? {}, "errmsg") ??
						`钉钉凭据校验失败（HTTP ${response.status}）`,
				};
			}
			case "feishu": {
				const appId = pick(config, "appId");
				const appSecret = pick(secrets, "appSecret");
				if (!appId || !appSecret) {
					return { ok: false, message: "缺少 App ID 或 App Secret" };
				}
				const response = await fetchImpl(
					"https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal",
					{
						method: "POST",
						signal,
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ app_id: appId, app_secret: appSecret }),
					},
				);
				const body = await readJson(response);
				if (body && body.code === 0) {
					return { ok: true, message: "飞书 tenant_access_token 获取成功" };
				}
				return {
					ok: false,
					message:
						pick(body ?? {}, "msg") ??
						`飞书凭据校验失败（HTTP ${response.status}）`,
				};
			}
		}
	} catch (cause) {
		const timedOut = cause instanceof Error && cause.name === "TimeoutError";
		return {
			ok: false,
			message: timedOut
				? "连接超时：请检查网络或出口代理"
				: `无法连接 ${providerLabel(provider)} 开放平台（可能被网络或出口代理拦截）`,
		};
	}
}

const PROVIDER_LABELS: Record<ImChannelProvider, string> = {
	wechat_official: "微信公众号",
	wechat_work: "企业微信",
	dingtalk: "钉钉",
	feishu: "飞书",
};

export function providerLabel(provider: ImChannelProvider): string {
	return PROVIDER_LABELS[provider];
}

async function readJson(
	response: Response,
): Promise<Record<string, unknown> | null> {
	try {
		const parsed: unknown = await response.json();
		return parsed !== null && typeof parsed === "object"
			? (parsed as Record<string, unknown>)
			: null;
	} catch {
		return null;
	}
}

function wechatError(
	body: Record<string, unknown> | null,
	fallback: string,
): string {
	const message = body ? pick(body, "errmsg") : null;
	if (!message) {
		return fallback;
	}
	const code = body?.errcode;
	return typeof code === "number" ? `${message}（${code}）` : message;
}
