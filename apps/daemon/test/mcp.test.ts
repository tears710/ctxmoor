import { describe, expect, test } from "bun:test";
import { runMcpHandshakeProbe } from "../src/mcp/probe";

describe("MCP SDK handshake on Bun", () => {
	test("initializes over Streamable HTTP and calls a tool", async () => {
		const result = await runMcpHandshakeProbe();
		expect(result.transport).toBe("streamable-http");
		expect(result.server?.name).toBe("ctxmoor-probe");
		expect(result.tools).toEqual(["ctxmoor.ping"]);
		const call = result.callResult as {
			content: Array<{ type: string; text: string }>;
		};
		expect(call.content[0]?.text).toBe("pong:bun");
	}, 20_000);
});
