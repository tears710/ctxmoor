import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { sourceConnections, sourceSnapshots } from "../src/db/schema";
import {
	collectKnowledgeBase,
	detectKnowledgeProviders,
} from "../src/services/knowledge-adapters";
import { SourceService } from "../src/services/source-service";
import { createHarness, type Harness } from "./fixtures/ctx5";

const harnesses: Harness[] = [];
const tempDirs: string[] = [];

function harness(): Harness {
	const created = createHarness();
	harnesses.push(created);
	return created;
}

function tempDir(prefix: string): string {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

function fakeRun(
	handler: (
		file: string,
		args: string[],
	) => {
		code: number;
		stdout?: string;
		stderr?: string;
	},
) {
	return async (file: string, args: string[]) => {
		const result = handler(file, args);
		return {
			code: result.code,
			stdout: result.stdout ?? "",
			stderr: result.stderr ?? "",
			timedOut: false,
		};
	};
}

afterEach(() => {
	for (const current of harnesses.splice(0)) current.close();
	for (const dir of tempDirs.splice(0)) {
		rmSync(dir, { recursive: true, force: true });
	}
});

describe("knowledge base adapters", () => {
	test("obsidian and ima read local markdown with provider prefixes", async () => {
		const dir = tempDir("ctxmoor-kb-obsidian-");
		writeFileSync(join(dir, "note.md"), "# note\n\nhello");
		writeFileSync(join(dir, ".hidden.md"), "hidden");
		writeFileSync(join(dir, "skip.bin"), "no");

		const obsidian = await collectKnowledgeBase({
			provider: "obsidian",
			path: dir,
		});
		expect(obsidian.docs).toHaveLength(1);
		expect(obsidian.docs[0]?.path).toBe("obsidian/note.md");
		expect(obsidian.docs[0]?.content).toContain("hello");

		const ima = await collectKnowledgeBase({ provider: "ima", path: dir });
		expect(ima.docs[0]?.path).toBe("ima/note.md");
	});

	test("dingtalk recurses folders and follows contentType=ALIDOC", async () => {
		const run = fakeRun((file, args) => {
			expect(file).toBe("dws");
			if (args.includes("+node-list")) {
				if (args.includes("--folder")) {
					return {
						code: 0,
						stdout: JSON.stringify({
							data: {
								nodes: [
									{
										nodeId: "n1",
										name: "规格说明",
										nodeType: "file",
										contentType: "ALIDOC",
										extension: "adoc",
									},
								],
							},
						}),
					};
				}
				return {
					code: 0,
					stdout: JSON.stringify({
						data: {
							nodes: [
								{
									nodeId: "f1",
									name: "子目录",
									nodeType: "folder",
									hasChildren: true,
								},
							],
						},
					}),
				};
			}
			expect(args).toContain("+fetch");
			return {
				code: 0,
				stdout: JSON.stringify({ data: { content: "# 规格\n\n正文" } }),
			};
		});
		const result = await collectKnowledgeBase(
			{ provider: "dingtalk_doc", workspaceId: "ws1" },
			{ run },
		);
		expect(result.docs).toHaveLength(1);
		expect(result.docs[0]?.path).toBe("dingtalk/n1/规格说明.md");
		expect(result.docs[0]?.content).toContain("正文");
	});

	test("feishu lists wiki nodes and fetches markdown bodies", async () => {
		const run = fakeRun((file, args) => {
			expect(file).toBe("lark-cli");
			if (args.includes("+node-list")) {
				return {
					code: 0,
					stdout: JSON.stringify({
						data: {
							items: [{ obj_token: "t1", title: "设计稿", obj_type: "docx" }],
						},
					}),
				};
			}
			return {
				code: 0,
				stdout: JSON.stringify({ data: { markdown: "# 设计稿" } }),
			};
		});
		const result = await collectKnowledgeBase(
			{ provider: "feishu_doc", workspaceId: "sp1" },
			{ run },
		);
		expect(result.docs[0]?.path).toBe("feishu/t1/设计稿.md");
		expect(result.docs[0]?.content).toContain("# 设计稿");
	});

	test("bailian retrieves chunks over HTTP with a bearer key", async () => {
		const calls: Array<{ url: string; body: unknown }> = [];
		const result = await collectKnowledgeBase(
			{
				provider: "bailian",
				workspaceId: "ws",
				agentId: "agent-1",
				queries: ["部署方式"],
				apiKeyEnv: "TEST_DASHSCOPE_KEY",
			},
			{
				env: { TEST_DASHSCOPE_KEY: "sk-test" },
				fetchImpl: (async (url, init) => {
					calls.push({
						url: String(url),
						body: JSON.parse(String(init?.body)),
					});
					return new Response(
						JSON.stringify({
							data: [
								{ content: "使用 docker compose 部署", title: "部署说明" },
							],
						}),
						{ status: 200 },
					);
				}) as typeof fetch,
			},
		);
		expect(calls[0]?.url).toBe(
			"https://ws.cn-beijing.maas.aliyuncs.com/api/v1/indices/knowledge/search",
		);
		expect(result.docs).toHaveLength(1);
		expect(result.docs[0]?.content).toContain("docker compose");

		await expect(
			collectKnowledgeBase(
				{
					provider: "bailian",
					workspaceId: "ws",
					agentId: "agent-1",
					queries: ["部署方式"],
					endpoint: "https://example.com",
				},
				{ env: { DASHSCOPE_API_KEY: "sk-test" } },
			),
		).rejects.toThrow("aliyuncs.com");
	});

	test("readiness reports local providers and missing credentials", async () => {
		const statuses = await detectKnowledgeProviders({
			env: { DASHSCOPE_API_KEY: "sk-test" },
			run: fakeRun(() => ({ code: 0, stdout: "ok" })),
		});
		const byProvider = Object.fromEntries(
			statuses.map((entry) => [entry.provider, entry]),
		);
		expect(byProvider.obsidian?.ready).toBe(true);
		expect(byProvider.ima?.ready).toBe(true);
		expect(byProvider.dingtalk_doc?.ready).toBe(true);
		expect(byProvider.feishu_doc?.ready).toBe(true);
		expect(byProvider.bailian?.ready).toBe(true);
		expect(byProvider.qmind?.ready).toBe(false);
	});

	test("dingtalk skips unchanged documents using the stored cursor", async () => {
		let updatedAt = 1_700_000_000_000;
		let fetches = 0;
		const run = fakeRun((file, args) => {
			expect(file).toBe("dws");
			if (args.includes("+node-list")) {
				return {
					code: 0,
					stdout: JSON.stringify({
						data: {
							nodes: [
								{
									nodeId: "n1",
									name: "规格说明",
									contentType: "ALIDOC",
									extension: "adoc",
									updateTime: updatedAt,
								},
							],
						},
					}),
				};
			}
			fetches += 1;
			return {
				code: 0,
				stdout: JSON.stringify({ data: { content: "# 规格\n\n正文" } }),
			};
		});

		const first = await collectKnowledgeBase(
			{ provider: "dingtalk_doc", workspaceId: "ws1" },
			{ run, known: { paths: new Set(), cursor: 0 } },
		);
		expect(first.docs[0]?.content).toContain("正文");
		expect(first.cursor).toBe(updatedAt);

		const second = await collectKnowledgeBase(
			{ provider: "dingtalk_doc", workspaceId: "ws1" },
			{
				run,
				known: {
					paths: new Set(["dingtalk/n1/规格说明.md"]),
					cursor: updatedAt,
				},
			},
		);
		expect(second.docs[0]?.content).toBeUndefined();
		expect(fetches).toBe(1);

		updatedAt += 5_000;
		const third = await collectKnowledgeBase(
			{ provider: "dingtalk_doc", workspaceId: "ws1" },
			{
				run,
				known: {
					paths: new Set(["dingtalk/n1/规格说明.md"]),
					cursor: updatedAt - 5_000,
				},
			},
		);
		expect(third.docs[0]?.content).toContain("正文");
		expect(fetches).toBe(2);
	});

	test("source sync reuses the cursor and keeps unchanged documents", async () => {
		const h = harness();
		let fetches = 0;
		const run = fakeRun((_file, args) => {
			if (args.includes("+node-list")) {
				return {
					code: 0,
					stdout: JSON.stringify({
						data: {
							nodes: [
								{
									nodeId: "n1",
									name: "规格说明",
									contentType: "ALIDOC",
									extension: "adoc",
									updateTime: 1_700_000_000_000,
								},
							],
						},
					}),
				};
			}
			fetches += 1;
			return {
				code: 0,
				stdout: JSON.stringify({ data: { content: "# 规格" } }),
			};
		});
		const sources = new SourceService({
			db: h.db,
			now: h.clock.now,
			sqlite: h.sqlite,
			knowledge: { run },
		});
		const source = sources.create({
			kind: "knowledge_base",
			name: "dingtalk:incremental",
			config: { provider: "dingtalk_doc", workspaceId: "ws1" },
			scopes: ["source:kb:dingtalk"],
		});
		const first = await sources.sync(source.id);
		expect(first.documents).toBe(1);
		expect(fetches).toBe(1);
		const second = await sources.sync(source.id);
		expect(second.documents).toBe(0);
		expect(fetches).toBe(1);
		expect(sources.documents(source.id)).toHaveLength(1);
		const row = h.db
			.select()
			.from(sourceConnections)
			.where(eq(sourceConnections.id, source.id))
			.get();
		expect(JSON.parse(row?.configJson ?? "{}").syncCursor).toBe(
			1_700_000_000_000,
		);
	});

	test("knowledge base sources reuse encrypted snapshot storage", async () => {
		const h = harness();
		const dir = tempDir("ctxmoor-kb-sync-");
		writeFileSync(join(dir, "note.md"), "secret knowledge body");
		const sources = new SourceService({
			db: h.db,
			now: h.clock.now,
			sqlite: h.sqlite,
		});
		const source = sources.create({
			kind: "knowledge_base",
			name: "obsidian:vault",
			config: { provider: "obsidian", path: dir },
			scopes: ["source:kb:notes"],
		});
		const report = await sources.sync(source.id);
		expect(report.documents).toBe(1);
		const documents = sources.documents(source.id);
		expect(documents[0]?.content).toContain("secret knowledge body");
		const snapshot = h.db
			.select()
			.from(sourceSnapshots)
			.where(eq(sourceSnapshots.sourceId, source.id))
			.get();
		expect(snapshot?.cipherText).not.toContain("secret knowledge body");
	});
});
