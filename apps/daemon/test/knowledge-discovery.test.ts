import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { memoryClaims } from "../src/db/schema";
import type { CommandRunner } from "../src/services/im-service";
import {
	bailianWorkspaceFromEnv,
	defaultBailianQueries,
	discoverKnowledgeTargets,
	normalizeKnowledgeBaseConfig,
} from "../src/services/knowledge-discovery";
import { createHarness, type Harness } from "./fixtures/ctx5";

const harnesses: Harness[] = [];

function harness(): Harness {
	const created = createHarness();
	harnesses.push(created);
	return created;
}

afterEach(() => {
	for (const current of harnesses.splice(0)) {
		current.close();
	}
});

function fakeRun(
	dwsOutput: string,
	feishuOutput: string | null,
): CommandRunner {
	return async (file) => {
		if (file === "dws") {
			return { code: 0, stdout: dwsOutput, stderr: "", timedOut: false };
		}
		if (file === "lark-cli") {
			return feishuOutput
				? { code: 0, stdout: feishuOutput, stderr: "", timedOut: false }
				: {
						code: 1,
						stdout: "",
						stderr: "not configured",
						timedOut: false,
					};
		}
		return { code: 1, stdout: "", stderr: "unknown", timedOut: false };
	};
}

describe("knowledge base auto discovery", () => {
	test("finds Obsidian vaults, wiki spaces and Bailian defaults", async () => {
		const h = harness();
		const home = mkdtempSync(join(tmpdir(), "ctxmoor-kb-home-"));
		try {
			const vault = join(home, "Notes");
			mkdirSync(vault);
			// The discovery service picks the config directory per platform, so
			// seed every location the test might run on.
			for (const configDir of [
				join(home, "Library", "Application Support", "obsidian"),
				join(home, ".config", "obsidian"),
			]) {
				mkdirSync(configDir, { recursive: true });
				writeFileSync(
					join(configDir, "obsidian.json"),
					JSON.stringify({
						vaults: {
							v1: { path: vault },
							v2: { path: join(home, "missing") },
						},
					}),
				);
			}

			h.db
				.insert(memoryClaims)
				.values({
					id: "clm_kbtest01",
					subject: "person:李哲",
					predicate: "prefers",
					scopeKey: "memory:kb",
					scopesJson: '["memory:kb"]',
					statementCipher: "v1.x",
					statementPreview: "喜欢先看结论",
					normalizedHash: "hash",
					confidence: 80,
					origin: "document",
					status: "approved",
					supersedesId: null,
					supersededById: null,
					decidedAt: null,
					decidedBy: null,
					decisionNote: null,
					createdAt: h.clock.now(),
					updatedAt: h.clock.now(),
				})
				.run();

			const discovery = await discoverKnowledgeTargets({
				db: h.db,
				homeDir: home,
				env: {
					DASHSCOPE_BASE_URL:
						"https://llm-bhgww32vf1z85ds9.cn-beijing.maas.aliyuncs.com",
					CTXMOOR_QMIND_MCP: "/opt/qmind-mcp",
				},
				run: fakeRun(
					JSON.stringify({
						data: {
							spaces: [
								{ workspaceId: "ws-1", name: "AI量化" },
								{ workspaceId: "ws-2", name: "Tears" },
							],
						},
					}),
					null,
				),
			});

			expect(discovery.obsidian).toEqual([{ id: vault, name: "Notes" }]);
			expect(discovery.dingtalk).toEqual([
				{ id: "ws-1", name: "AI量化" },
				{ id: "ws-2", name: "Tears" },
			]);
			expect(discovery.feishu).toEqual([]);
			expect(discovery.errors.length).toBe(1);
			expect(discovery.qmind.command).toBe("/opt/qmind-mcp");
			expect(discovery.bailian.workspaceId).toBe("bhgww32vf1z85ds9");
			expect(discovery.bailian.queries).toContain("李哲");
			expect(discovery.bailian.queries).toContain("当前项目");
		} finally {
			rmSync(home, { recursive: true, force: true });
		}
	});

	test("fills Bailian and QMind defaults so the form stays minimal", () => {
		const bailian = normalizeKnowledgeBaseConfig(
			{ provider: "bailian", agentId: "agent-1" },
			{
				env: {
					DASHSCOPE_BASE_URL:
						"https://llm-abcdef123.cn-beijing.maas.aliyuncs.com",
				},
			},
		);
		expect(bailian.workspaceId).toBe("abcdef123");
		expect(bailian.apiKeyEnv).toBe("DASHSCOPE_API_KEY");
		expect(bailian.endpoint).toBe(
			"https://abcdef123.cn-beijing.maas.aliyuncs.com",
		);
		expect(bailian.queries?.length).toBeGreaterThan(0);

		const qmind = normalizeKnowledgeBaseConfig(
			{ provider: "qmind" },
			{ env: { CTXMOOR_QMIND_MCP: "/opt/qmind-mcp" } },
		);
		expect(qmind.command).toBe("/opt/qmind-mcp");

		expect(
			bailianWorkspaceFromEnv({ DASHSCOPE_WORKSPACE_ID: "explicit" }),
		).toBe("explicit");
		expect(
			defaultBailianQueries(undefined).every((query) => query.length > 0),
		).toBe(true);
	});
});
