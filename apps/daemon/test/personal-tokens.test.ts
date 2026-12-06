import { afterEach, describe, expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { eq } from "drizzle-orm";
import { createApp } from "../src/app";
import { auditEvents, personalMcpTokens } from "../src/db/schema";
import { authenticatePersonalToken } from "../src/mcp/auth";
import { createMcpGateway } from "../src/mcp/gateway";
import {
	createPersonalToken,
	listPersonalTokens,
	PERSONAL_TOKEN_PREFIX,
	revokePersonalToken,
} from "../src/services/personal-token-service";
import { createHarness, type Harness } from "./fixtures/ctx5";

const open: Array<() => void> = [];

afterEach(() => {
	while (open.length > 0) {
		open.pop()?.();
	}
});

function harness(): Harness {
	const h = createHarness();
	open.push(h.close);
	return h;
}

describe("personal token service", () => {
	test("issues a one-time secret and stores only the hash and prefix", () => {
		const h = harness();
		const issued = createPersonalToken(
			h.db,
			{ name: "Qoder · 本机", scope: "read", expiryDays: 90 },
			h.clock.now,
		);
		expect(issued.secret.startsWith(PERSONAL_TOKEN_PREFIX)).toBe(true);
		expect(issued.secret.length).toBe(PERSONAL_TOKEN_PREFIX.length + 32);
		expect(issued.token.prefix).toStartWith("ctxmcp_");
		expect(issued.token.status).toBe("active");
		expect(issued.token.scopes).toEqual(["read"]);

		const row = h.db
			.select()
			.from(personalMcpTokens)
			.where(eq(personalMcpTokens.id, issued.token.id))
			.get();
		expect(row?.tokenHash.startsWith("sha256:")).toBe(true);
		expect(row?.tokenHash).not.toContain(issued.secret);
		expect(listPersonalTokens(h.db)).toHaveLength(1);
	});

	test("revoke is idempotent in effect and rejects the credential at auth", () => {
		const h = harness();
		const issued = createPersonalToken(
			h.db,
			{ name: "CI 构建机", expiryDays: 30 },
			h.clock.now,
		);
		const revoked = revokePersonalToken(
			h.db,
			issued.token.id,
			h.clock.now,
		);
		expect(revoked.status).toBe("revoked");
		expect(() =>
			authenticatePersonalToken(
				h.db,
				`Bearer ${issued.secret}`,
				h.clock.now,
			),
		).toThrow("personal token revoked");
	});

	test("expired tokens are denied after a hash match", () => {
		const h = harness();
		const issued = createPersonalToken(
			h.db,
			{ name: "旧笔记本", expiryDays: 30 },
			h.clock.now,
		);
		h.clock.advance(31 * 24 * 60 * 60 * 1000);
		expect(() =>
			authenticatePersonalToken(
				h.db,
				`Bearer ${issued.secret}`,
				h.clock.now,
			),
		).toThrow("personal token expired");
	});
});

describe("personal token MCP access", () => {
	function startGateway(h: Harness) {
		const gateway = createMcpGateway({
			db: h.db,
			services: h.services,
			now: h.clock.now,
		});
		const app = createApp({
			db: h.db,
			sqlite: h.sqlite,
			services: h.services,
			mcpGateway: gateway,
		});
		const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: app.fetch });
		open.push(() => server.stop(true));
		return `http://127.0.0.1:${server.port}`;
	}

	async function connect(url: string, secret: string): Promise<Client> {
		const client = new Client({ name: "personal-token-test", version: "0.1.0" });
		const transport = new StreamableHTTPClientTransport(new URL(`${url}/mcp`), {
			requestInit: { headers: { Authorization: `Bearer ${secret}` } },
		});
		await client.connect(transport);
		return client;
	}

	test("personal tokens get the read surface and write owner-scoped evidence", async () => {
		const h = harness();
		const url = startGateway(h);
		const issued = createPersonalToken(
			h.db,
			{ name: "Qoder · 本机", expiryDays: 90 },
			h.clock.now,
		);
		const client = await connect(url, issued.secret);
		const tools = (await client.listTools()).tools.map((tool) => tool.name);
		expect(tools).toContain("ontology.stats");
		expect(tools).toContain("capability.search");
		expect(tools).not.toContain("context.pack");

		const result = await client.callTool({
			name: "ontology.stats",
			arguments: {},
		});
		expect(result.isError).toBeFalsy();
		const body = result.structuredContent as { traceId: string };
		expect(body.traceId).toStartWith("trace_");

		const event = h.db
			.select()
			.from(auditEvents)
			.where(eq(auditEvents.traceId, body.traceId))
			.get();
		expect(event?.actor).toBe(`personal:${issued.token.id}`);

		const row = h.db
			.select()
			.from(personalMcpTokens)
			.where(eq(personalMcpTokens.id, issued.token.id))
			.get();
		expect(row?.lastUsedAt).toBe(h.clock.now());
	});

	test("revoked tokens cannot open an MCP session", async () => {
		const h = harness();
		const url = startGateway(h);
		const issued = createPersonalToken(
			h.db,
			{ name: "已撤销", expiryDays: 90 },
			h.clock.now,
		);
		revokePersonalToken(h.db, issued.token.id, h.clock.now);
		await expect(connect(url, issued.secret)).rejects.toThrow();
	});
});
