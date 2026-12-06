import { describe, expect, test } from "bun:test";
import { ImService, probeImProvider } from "../src/services/im-service";
import { createHarness } from "./fixtures/ctx5";

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "content-type": "application/json" },
	});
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
