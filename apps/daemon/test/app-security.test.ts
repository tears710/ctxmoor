import { afterEach, describe, expect, test } from "bun:test";
import { createApp } from "../src/app";
import { OwnerAuthService } from "../src/auth/owner";
import { ownerBindings } from "../src/db/schema";
import { createPersonalToken } from "../src/services/personal-token-service";
import { createHarness, type Harness } from "./fixtures/ctx5";

const harnesses: Harness[] = [];

function harness(): Harness {
	const created = createHarness();
	harnesses.push(created);
	return created;
}

afterEach(() => {
	for (const current of harnesses.splice(0)) current.close();
});

function appFor(h: Harness, allowedHosts?: string[]) {
	const at = h.clock.now();
	h.db
		.insert(ownerBindings)
		.values({ id: "owner", userId: "user_owner", createdAt: at, updatedAt: at })
		.run();
	const ownerAuth = new OwnerAuthService(h.db, async () => null, {
		now: h.clock.now,
	});
	return createApp({
		db: h.db,
		sqlite: h.sqlite,
		services: h.services,
		ownerAuth,
		trustedOrigins: ["https://console.example.com"],
		allowedHosts,
	});
}

describe("remote console security contract", () => {
	test("CORS preflight allows the authorization header for a trusted origin", async () => {
		const h = harness();
		const app = appFor(h);
		const response = await app.request("/trpc/owner.status", {
			method: "OPTIONS",
			headers: {
				origin: "https://console.example.com",
				"access-control-request-method": "POST",
				"access-control-request-headers": "authorization,content-type",
			},
		});
		expect(response.status).toBe(204);
		expect(response.headers.get("access-control-allow-origin")).toBe(
			"https://console.example.com",
		);
		expect(
			response.headers.get("access-control-allow-headers")?.toLowerCase(),
		).toContain("authorization");
	});

	test("untrusted origins receive no allow-origin header", async () => {
		const h = harness();
		const app = appFor(h);
		const response = await app.request("/trpc/owner.status", {
			method: "OPTIONS",
			headers: {
				origin: "https://evil.example.com",
				"access-control-request-method": "POST",
			},
		});
		expect(response.headers.get("access-control-allow-origin")).toBeNull();
	});

	test("bearer tokens authenticate tRPC while anonymous calls are rejected", async () => {
		const h = harness();
		const app = appFor(h);
		const issued = createPersonalToken(
			h.db,
			{ name: "remote", scope: "govern", expiryDays: 30 },
			h.clock.now,
		);
		const authorized = await app.request(
			`/trpc/owner.status?input=${encodeURIComponent("{}")}`,
			{
				headers: {
					authorization: `Bearer ${issued.secret}`,
					origin: "https://console.example.com",
				},
			},
		);
		expect(authorized.status).toBe(200);
		const body = (await authorized.json()) as {
			result?: { data?: { isOwner?: boolean } };
		};
		expect(body.result?.data?.isOwner).toBe(true);

		const anonymous = await app.request(
			`/trpc/owner.status?input=${encodeURIComponent("{}")}`,
			{ headers: { origin: "https://console.example.com" } },
		);
		expect(anonymous.status).toBe(401);
	});

	test("POST without an origin is refused", async () => {
		const h = harness();
		const app = appFor(h);
		const response = await app.request("/trpc/actions.execute", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ id: "action_missing" }),
		});
		expect(response.status).toBe(403);
	});

	test("tunnel hosts pass only when allow-listed", async () => {
		const h = harness();
		const app = appFor(h, ["ctxmoor-test.trycloudflare.com"]);
		const tunnel = await app.request("/healthz", {
			headers: { host: "ctxmoor-test.trycloudflare.com" },
		});
		expect(tunnel.status).toBe(200);

		const stranger = await app.request("/healthz", {
			headers: { host: "evil.example.com" },
		});
		expect(stranger.status).toBe(403);
	});
});
