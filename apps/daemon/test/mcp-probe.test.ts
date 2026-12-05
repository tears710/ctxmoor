import { describe, expect, test } from "bun:test";
import { createHash, randomUUID } from "node:crypto";
import {
	mkdtempSync,
	readFileSync,
	rmSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";

describe("Bun MCP SDK compatibility", () => {
	test("initializes and calls a test-only tool with an isolated fake file vault", async () => {
		const directory = mkdtempSync(join(tmpdir(), "ctxmoor-vault-probe-"));
		const path = join(directory, "fixture.secret");
		const value = "synthetic-credential-not-a-real-secret";
		writeFileSync(path, value, { mode: 0o600 });
		const server = new McpServer({
			name: "ctxmoor-test-probe",
			version: "0.1.0",
		});
		const transport = new WebStandardStreamableHTTPServerTransport({
			sessionIdGenerator: randomUUID,
			enableJsonResponse: true,
			keepAliveMs: 0,
		});
		server.registerTool(
			"probe",
			{
				description: "Test-only fixture vault probe",
				inputSchema: {},
			},
			async () => ({
				content: [
					{
						type: "text" as const,
						text: createHash("sha256").update(readFileSync(path)).digest("hex"),
					},
				],
			}),
		);
		await server.connect(transport);
		const client = new Client({
			name: "ctxmoor-test-client",
			version: "0.1.0",
		});
		const http = new StreamableHTTPClientTransport(
			new URL("http://127.0.0.1/mcp"),
			{
				fetch: async (input, init) =>
					transport.handleRequest(new Request(input.toString(), init)),
			},
		);
		try {
			await client.connect(http);
			expect(client.getServerVersion()).toEqual({
				name: "ctxmoor-test-probe",
				version: "0.1.0",
			});
			expect(await client.listTools()).toMatchObject({
				tools: [{ name: "probe" }],
			});
			const result = await client.callTool({ name: "probe", arguments: {} });
			expect(result).toMatchObject({
				content: [
					{
						type: "text",
						text: createHash("sha256").update(value).digest("hex"),
					},
				],
			});
			expect(JSON.stringify(result)).not.toContain(value);
			unlinkSync(path);
		} finally {
			await client.close();
			await server.close();
			rmSync(directory, { recursive: true });
		}
	});
});
