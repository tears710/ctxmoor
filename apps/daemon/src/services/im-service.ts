import { eq } from "drizzle-orm";
import type { DaemonDatabase } from "../db/client";
import { parseObject } from "../db/json";
import { type ImChannelProvider, imChannels } from "../db/schema";
import { DomainError } from "../errors";

const PROBE_TIMEOUT_MS = 8_000;
const COMMAND_TIMEOUT_MS = 12_000;
const OUTPUT_CAP = 4_096;

export const IM_PROVIDERS: readonly ImChannelProvider[] = [
	"dingtalk_dws",
	"feishu_cli",
	"wechat_linux",
	"wechat_official",
	"wechat_work",
	"dingtalk",
	"feishu",
];

/**
 * Bridge channels ride on a locally authenticated client (DingTalk DWS CLI,
 * Feishu CLI, containerized WeChat) and keep no platform credentials here.
 */
export const IM_BRIDGE_PROVIDERS = [
	"dingtalk_dws",
	"feishu_cli",
	"wechat_linux",
] as const satisfies readonly ImChannelProvider[];

export function isBridgeProvider(
	provider: ImChannelProvider,
): provider is (typeof IM_BRIDGE_PROVIDERS)[number] {
	return (IM_BRIDGE_PROVIDERS as readonly string[]).includes(provider);
}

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

/** Official-platform providers keep their exchange-token probe; bridge ones run locally. */
export type OfficialImProvider = Exclude<
	ImChannelProvider,
	(typeof IM_BRIDGE_PROVIDERS)[number]
>;

/**
 * Exchanges each provider's own credentials for a token, so a saved channel is
 * verified against the real API before it is trusted. Error text never includes
 * the request URL, which for WeChat carries the app secret as a query param.
 */
export async function probeImProvider(
	provider: OfficialImProvider,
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

export interface CommandResult {
	code: number;
	stdout: string;
	stderr: string;
	timedOut: boolean;
}

export type CommandRunner = (
	file: string,
	args: string[],
	options?: { timeoutMs?: number },
) => Promise<CommandResult>;

function capOutput(text: string): string {
	return text.length > OUTPUT_CAP ? text.slice(0, OUTPUT_CAP) : text;
}

/** Runs one local command with a hard kill timeout; spawn failures resolve as code 127. */
export function runCommand(
	file: string,
	args: string[],
	options?: { timeoutMs?: number },
): Promise<CommandResult> {
	const timeoutMs = options?.timeoutMs ?? COMMAND_TIMEOUT_MS;
	return new Promise((resolve) => {
		let proc: ReturnType<typeof Bun.spawn>;
		try {
			proc = Bun.spawn({
				cmd: [file, ...args],
				stdout: "pipe",
				stderr: "pipe",
			});
		} catch (cause) {
			resolve({
				code: 127,
				stdout: "",
				stderr: cause instanceof Error ? cause.message : String(cause),
				timedOut: false,
			});
			return;
		}
		let timedOut = false;
		const timer = setTimeout(() => {
			timedOut = true;
			proc.kill();
		}, timeoutMs);
		void Promise.all([
			new Response(proc.stdout as ReadableStream<Uint8Array>)
				.text()
				.catch(() => ""),
			new Response(proc.stderr as ReadableStream<Uint8Array>)
				.text()
				.catch(() => ""),
			proc.exited,
		]).then(([stdout, stderr, exit]) => {
			clearTimeout(timer);
			resolve({
				code: Number.isFinite(exit) ? exit : 1,
				stdout: capOutput(stdout),
				stderr: capOutput(stderr),
				timedOut,
			});
		});
	});
}

function safeJson(text: string): Record<string, unknown> | null {
	try {
		const parsed: unknown = JSON.parse(text.trim());
		return parsed !== null && typeof parsed === "object"
			? (parsed as Record<string, unknown>)
			: null;
	} catch {
		return null;
	}
}

function commandFailure(
	label: string,
	command: string,
	result: CommandResult,
): string {
	if (result.code === 127) {
		return `未找到 ${label}（${command}）：请确认命令名或填写绝对路径`;
	}
	if (result.timedOut) {
		return `${label} 探活超时`;
	}
	const detail = (result.stderr || result.stdout).trim().split("\n").pop();
	return detail
		? `${label} 探活失败：${detail.slice(0, 200)}`
		: `${label} 探活失败（退出码 ${result.code}）`;
}

function containerFailure(container: string, result: CommandResult): string {
	if (result.code === 127) {
		return "本机未找到 docker 命令，无法检查微信容器";
	}
	const detail = result.stderr.trim().toLowerCase();
	if (detail.includes("cannot connect")) {
		return "Docker 守护进程未运行，无法检查微信容器";
	}
	if (detail.includes("no such object")) {
		return `微信容器 ${container} 不存在，请先启动容器`;
	}
	if (result.timedOut) {
		return "docker inspect 超时";
	}
	const raw = result.stderr.trim();
	return raw
		? `容器探活失败：${raw.slice(0, 200)}`
		: `容器探活失败（退出码 ${result.code}）`;
}

/**
 * Bridge probes verify the local client itself (CLI auth state or container
 * health) instead of exchanging platform credentials.
 */
async function probeImBridge(
	provider: ImChannelProvider,
	config: Record<string, unknown>,
	run: CommandRunner,
): Promise<ProbeResponse> {
	switch (provider) {
		case "dingtalk_dws": {
			const cliPath = pick(config, "cliPath") ?? "dws";
			const result = await run(
				cliPath,
				[
					"auth",
					"status",
					"-f",
					"json",
					"--timeout",
					String(Math.floor(PROBE_TIMEOUT_MS / 1000)),
				],
				{ timeoutMs: COMMAND_TIMEOUT_MS },
			);
			const status = safeJson(result.stdout);
			if (status?.authenticated === true) {
				const corp = pick(status, "corp_name");
				const user = pick(status, "user_name");
				return {
					ok: true,
					message: `DWS 已登录${corp ? ` · ${corp}` : ""}${user ? ` · ${user}` : ""}`,
				};
			}
			if (status && status.authenticated === false) {
				return {
					ok: false,
					message: "DWS CLI 未登录：请在终端运行 dws auth login 后重试",
				};
			}
			return {
				ok: false,
				message: commandFailure("DWS CLI", cliPath, result),
			};
		}
		case "feishu_cli": {
			const command = pick(config, "command") ?? "lark-cli";
			const result = await run(command, ["auth", "status", "--json"], {
				timeoutMs: 8_000,
			});
			// lark-cli prints the status JSON to stdout in a TTY and to stderr
			// with a non-zero exit code when spawned without a terminal.
			const status = safeJson(result.stdout) ?? safeJson(result.stderr);
			if (status?.ok === true) {
				const user = pick(status, "user_name") ?? pick(status, "username");
				const tenant =
					pick(status, "tenant_name") ?? pick(status, "tenantName");
				return {
					ok: true,
					message: `飞书 CLI 已登录${tenant ? ` · ${tenant}` : ""}${user ? ` · ${user}` : ""}`,
				};
			}
			if (status && status.ok === false) {
				const error = status.error as Record<string, unknown> | undefined;
				const type = typeof error?.type === "string" ? error.type : "";
				const message = pick(error ?? {}, "message");
				if (type === "config") {
					return {
						ok: false,
						message:
							"飞书 CLI 未配置：请运行 lark-cli config init --new 完成应用配置",
					};
				}
				if (type === "auth") {
					return {
						ok: false,
						message: "飞书 CLI 未登录：请运行 lark-cli auth login 后重试",
					};
				}
				return {
					ok: false,
					message: message
						? `飞书 CLI 探活失败：${message.slice(0, 200)}`
						: "飞书 CLI 登录态不可用，请在 CLI 侧重新登录",
				};
			}
			return {
				ok: false,
				message: commandFailure("飞书 CLI", command, result),
			};
		}
		case "wechat_linux": {
			const container = pick(config, "container");
			if (!container) {
				return { ok: false, message: "缺少微信容器名称" };
			}
			const result = await run(
				"docker",
				["inspect", "--format", "{{.State.Status}}", container],
				{ timeoutMs: 8_000 },
			);
			const state = result.stdout.trim();
			if (result.code === 0 && state === "running") {
				return { ok: true, message: `微信容器 ${container} 运行中` };
			}
			if (result.code === 0) {
				return {
					ok: false,
					message: `微信容器 ${container} 当前状态：${state || "未知"}`,
				};
			}
			return { ok: false, message: containerFailure(container, result) };
		}
		default:
			return { ok: false, message: "不支持的桥接渠道" };
	}
}

export interface ProbeDeps {
	fetchImpl?: typeof fetch;
	run?: CommandRunner;
}

/** Probes one channel: bridge providers run local commands, official ones exchange tokens. */
export async function probeImChannel(
	provider: ImChannelProvider,
	config: Record<string, unknown>,
	secrets: Record<string, unknown>,
	deps: ProbeDeps = {},
): Promise<ProbeResponse> {
	if (isBridgeProvider(provider)) {
		return probeImBridge(provider, config, deps.run ?? runCommand);
	}
	return probeImProvider(provider, config, secrets, deps.fetchImpl ?? fetch);
}

const PROVIDER_LABELS: Record<ImChannelProvider, string> = {
	dingtalk_dws: "钉钉 DWS CLI",
	feishu_cli: "飞书 CLI",
	wechat_linux: "微信 Linux 容器",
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
