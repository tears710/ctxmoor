import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { Hono } from "hono";
import { z } from "zod";

export interface McpProbeResult {
	transport: "streamable-http";
	endpoint: string;
	server: { name: string; version: string } | undefined;
	tools: string[];
	callResult: unknown;
}

/**
 * Minimal MCP Streamable HTTP handshake used to prove the SDK runs on Bun
 * before CTX-7 builds the real gateway (spec §15). Stateless transport keeps
 * the probe dependency-free.
 */
export async function runMcpHandshakeProbe(): Promise<McpProbeResult> {
	const mcp = new McpServer({ name: "ctxmoor-probe", version: "0.1.0" });
	mcp.registerTool(
		"ctxmoor.ping",
		{
			description: "Probe tool: echoes the message",
			inputSchema: { message: z.string().optional() },
		},
		async ({ message }) => ({
			content: [{ type: "text", text: `pong:${message ?? ""}` }],
		}),
	);

	const transport = new WebStandardStreamableHTTPServerTransport({
		sessionIdGenerator: () => crypto.randomUUID(),
		enableJsonResponse: true,
	});
	await mcp.connect(transport);

	const app = new Hono();
	app.all("/mcp", (c) => transport.handleRequest(c.req.raw));

	const httpServer = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		fetch: app.fetch,
	});
	const endpoint = `http://127.0.0.1:${httpServer.port}/mcp`;
	const client = new Client({ name: "ctxmoor-probe-client", version: "0.1.0" });

	try {
		await client.connect(new StreamableHTTPClientTransport(new URL(endpoint)));
		const tools = await client.listTools();
		const callResult = await client.callTool({
			name: "ctxmoor.ping",
			arguments: { message: "bun" },
		});
		return {
			transport: "streamable-http",
			endpoint,
			server: client.getServerVersion(),
			tools: tools.tools.map((tool) => tool.name),
			callResult,
		};
	} finally {
		await client.close();
		httpServer.stop(true);
		await mcp.close();
	}
}
