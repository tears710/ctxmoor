import { describe, expect, test } from "bun:test";
import {
	type CommandRunner,
	ImService,
	probeImChannel,
	probeImProvider,
} from "../src/services/im-service";
import { createHarness } from "./fixtures/ctx5";

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "content-type": "application/json" },
	});
}

function fakeRun(
	output: (args: string[]) => { code: number; stdout: string; stderr?: string },
): CommandRunner {
	return async (_file, args) => {
		const result = output(args);
		return { ...result, stderr: result.stderr ?? "", timedOut: false };
	};
}

describe("im channels", () => {
	test("tracks test state and rejects duplicate names", () => {
		const fx = createHarness();
		try {
			const channels = new ImService({ db: fx.db, now: () => 1000 });
			const created = channels.create({
				id: "im_test",
				provider: "dingtalk",
				name: "work",
				config: { appKey: "app-key" },
				credentialId: null,
			});
			expect(created.hasSecret).toBe(false);
			expect(JSON.stringify(created)).not.toContain("appSecret");

			expect(() =>
				channels.create({
					id: "im_dup",
					provider: "feishu",
					name: "work",
					config: { appId: "cli_x" },
					credentialId: null,
				}),
			).toThrow();

			const failed = channels.recordTest("im_test", {
				ok: false,
				message: "无效凭据",
			});
			expect(failed.status).toBe("error");
			expect(failed.lastTestOk).toBe(false);

			const recovered = channels.recordTest("im_test", {
				ok: true,
				message: "ok",
			});
			expect(recovered.status).toBe("active");
			expect(recovered.lastError).toBeNull();
		} finally {
			fx.close();
		}
	});

	test("probes each provider on its own endpoint without echoing secrets", async () => {
		const seen: string[] = [];
		const fetchImpl = (async (input: string | URL | Request) => {
			const url = String(input);
			seen.push(url);
			if (url.includes("qyapi.weixin.qq.com")) {
				return jsonResponse({ errcode: 40013, errmsg: "invalid corpid" });
			}
			if (url.includes("api.weixin.qq.com")) {
				return jsonResponse({ access_token: "token" });
			}
			if (url.includes("dingtalk.com")) {
				return jsonResponse({ accessToken: "token" });
			}
			return jsonResponse({ code: 0, tenant_access_token: "token" });
		}) as unknown as typeof fetch;

		const official = await probeImProvider(
			"wechat_official",
			{ appId: "wx123" },
			{ appSecret: "SECRET-VALUE" },
			fetchImpl,
		);
		expect(official.ok).toBe(true);

		const work = await probeImProvider(
			"wechat_work",
			{ corpId: "corp" },
			{ corpSecret: "SECRET-VALUE" },
			fetchImpl,
		);
		expect(work.ok).toBe(false);
		expect(work.message).not.toContain("SECRET-VALUE");

		expect(
			(
				await probeImProvider(
					"dingtalk",
					{ appKey: "key" },
					{ appSecret: "SECRET-VALUE" },
					fetchImpl,
				)
			).ok,
		).toBe(true);
		expect(
			(
				await probeImProvider(
					"feishu",
					{ appId: "cli_x" },
					{ appSecret: "SECRET-VALUE" },
					fetchImpl,
				)
			).ok,
		).toBe(true);
		expect(seen.some((url) => url.includes("open.feishu.cn"))).toBe(true);
	});

	test("network failures degrade to a provider-specific message", async () => {
		const fetchImpl = (async () => {
			throw new TypeError("fetch failed");
		}) as unknown as typeof fetch;
		const result = await probeImProvider(
			"feishu",
			{ appId: "cli_x" },
			{ appSecret: "SECRET-VALUE" },
			fetchImpl,
		);
		expect(result.ok).toBe(false);
		expect(result.message).toContain("飞书");
		expect(result.message).not.toContain("SECRET-VALUE");
	});
});

describe("im bridge channels", () => {
	test("dingtalk_dws probe reads the CLI auth status", async () => {
		const run = fakeRun(() => ({
			code: 0,
			stdout: JSON.stringify({
				authenticated: true,
				corp_name: "测试企业",
				user_name: "张三",
			}),
		}));
		const ok = await probeImChannel("dingtalk_dws", {}, {}, { run });
		expect(ok.ok).toBe(true);
		expect(ok.message).toContain("测试企业");
		expect(ok.message).toContain("张三");

		const loggedOut = await probeImChannel(
			"dingtalk_dws",
			{},
			{},
			{
				run: fakeRun(() => ({
					code: 0,
					stdout: JSON.stringify({ authenticated: false }),
				})),
			},
		);
		expect(loggedOut.ok).toBe(false);
		expect(loggedOut.message).toContain("dws auth login");

		const missing = await probeImChannel(
			"dingtalk_dws",
			{},
			{},
			{
				run: fakeRun(() => ({
					code: 127,
					stdout: "",
				})),
			},
		);
		expect(missing.ok).toBe(false);
		expect(missing.message).toContain("未找到 DWS CLI");
	});

	test("feishu_cli and wechat_linux probes verify local tooling", async () => {
		const run = fakeRun((args) => {
			if (args.includes("auth")) {
				return {
					code: 0,
					stdout: JSON.stringify({
						ok: true,
						tenant_name: "测试租户",
						user_name: "张三",
					}),
				};
			}
			return { code: 0, stdout: "running\n" };
		});
		const feishu = await probeImChannel(
			"feishu_cli",
			{ command: "lark-cli" },
			{},
			{ run },
		);
		expect(feishu.ok).toBe(true);
		expect(feishu.message).toContain("测试租户");
		expect(feishu.message).toContain("张三");

		const notConfigured = await probeImChannel(
			"feishu_cli",
			{},
			{},
			{
				run: fakeRun(() => ({
					code: 3,
					stdout: "",
					// lark-cli emits the status JSON on stderr when spawned without a TTY.
					stderr: JSON.stringify({
						ok: false,
						error: { type: "config", subtype: "not_configured" },
					}),
				})),
			},
		);
		expect(notConfigured.ok).toBe(false);
		expect(notConfigured.message).toContain("lark-cli config init");

		const notLoggedIn = await probeImChannel(
			"feishu_cli",
			{ command: "lark-cli" },
			{},
			{
				run: fakeRun(() => ({
					code: 0,
					stdout: JSON.stringify({
						ok: false,
						error: { type: "auth", subtype: "not_logged_in" },
					}),
				})),
			},
		);
		expect(notLoggedIn.ok).toBe(false);
		expect(notLoggedIn.message).toContain("lark-cli auth login");

		const missingBinary = await probeImChannel(
			"feishu_cli",
			{ command: "lark-cli" },
			{},
			{
				run: fakeRun(() => ({
					code: 127,
					stdout: "",
				})),
			},
		);
		expect(missingBinary.ok).toBe(false);
		expect(missingBinary.message).toContain("未找到 飞书 CLI");

		const wechat = await probeImChannel(
			"wechat_linux",
			{ container: "wechat-linux" },
			{},
			{ run },
		);
		expect(wechat.ok).toBe(true);
		expect(wechat.message).toContain("wechat-linux");

		const exited = await probeImChannel(
			"wechat_linux",
			{ container: "wechat-linux" },
			{},
			{
				run: fakeRun(() => ({ code: 0, stdout: "exited\n" })),
			},
		);
		expect(exited.ok).toBe(false);
		expect(exited.message).toContain("exited");

		const missingContainer = await probeImChannel(
			"wechat_linux",
			{ container: "wechat-linux" },
			{},
			{
				run: fakeRun(() => ({
					code: 1,
					stdout: "",
				})),
			},
		);
		expect(missingContainer.ok).toBe(false);
		expect(missingContainer.message).toContain("退出码 1");
	});

	test("bridge channels persist without platform secrets", () => {
		const fx = createHarness();
		try {
			const channels = new ImService({ db: fx.db, now: () => 1000 });
			const created = channels.create({
				id: "im_dws",
				provider: "dingtalk_dws",
				name: "钉钉本机",
				config: { cliPath: "/opt/dws" },
				credentialId: null,
			});
			expect(created.hasSecret).toBe(false);
			expect(created.status).toBe("active");
			expect(channels.get("im_dws").provider).toBe("dingtalk_dws");
		} finally {
			fx.close();
		}
	});
});
