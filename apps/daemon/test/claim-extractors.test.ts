import { describe, expect, test } from "bun:test";
import {
	extractMarkdownClaims,
	isMarkdownDocument,
} from "../src/services/claim-extractors";

describe("markdown claim extraction", () => {
	test("reads key/value bullets under a level-2 heading with either colon", () => {
		const claims = extractMarkdownClaims(
			[
				"## 李哲",
				"- 时区: Asia/Shanghai",
				"- 偏好：简洁回答",
				"* 语言: 中文",
				"+ 角色: 维护者",
				"1. 编号: 42",
				"2) 括号: 70",
			].join("\n"),
		);
		expect(claims).toEqual([
			{
				subject: "李哲",
				predicate: "时区",
				statement: "Asia/Shanghai",
				confidence: 50,
			},
			{
				subject: "李哲",
				predicate: "偏好",
				statement: "简洁回答",
				confidence: 50,
			},
			{
				subject: "李哲",
				predicate: "语言",
				statement: "中文",
				confidence: 50,
			},
			{
				subject: "李哲",
				predicate: "角色",
				statement: "维护者",
				confidence: 50,
			},
			{
				subject: "李哲",
				predicate: "编号",
				statement: "42",
				confidence: 50,
			},
			{
				subject: "李哲",
				predicate: "括号",
				statement: "70",
				confidence: 50,
			},
		]);
	});

	test("ignores bullets until a level-2 heading sets the subject", () => {
		expect(
			extractMarkdownClaims(
				["# 文档", "- 早期: 无主体", "正文段落", "## 主体", "- 键: 值域"].join(
					"\n",
				),
			),
		).toEqual([
			{ subject: "主体", predicate: "键", statement: "值域", confidence: 50 },
		]);
	});

	test("switches subject at each heading and clears it on a markup-only heading", () => {
		const claims = extractMarkdownClaims(
			["## 甲", "- a: 11", "### 乙", "- b: 22", "## **", "- c: 33"].join("\n"),
		);
		expect(claims.map((claim) => claim.subject)).toEqual(["甲", "乙"]);
	});

	test("falls back to a note for bullets without a usable key/value split", () => {
		const claims = extractMarkdownClaims(
			[
				"## 李哲",
				"- 喜欢简洁的回答",
				"- 短",
				"- 键: x",
				"- : 没有键",
				`- ${"长".repeat(41)}: 值`,
			].join("\n"),
		);
		expect(claims).toEqual([
			{
				subject: "李哲",
				predicate: "note",
				statement: "喜欢简洁的回答",
				confidence: 50,
			},
			{
				subject: "李哲",
				predicate: "note",
				statement: "键: x",
				confidence: 50,
			},
			{
				subject: "李哲",
				predicate: "note",
				statement: ": 没有键",
				confidence: 50,
			},
			{
				subject: "李哲",
				predicate: "note",
				statement: `${"长".repeat(41)}: 值`,
				confidence: 50,
			},
		]);
	});

	test("skips task items and strips a leading link label", () => {
		const claims = extractMarkdownClaims(
			[
				"## 李哲",
				"- [ ] 待办: 未完成",
				"- [x] 已完成: 事项",
				"- [X] 大写: 事项",
				"- [文档] 键: 值域",
			].join("\n"),
		);
		expect(claims).toEqual([
			{ subject: "李哲", predicate: "键", statement: "值域", confidence: 50 },
		]);
	});

	test("skips URLs, over-long bullets, code fences and front matter", () => {
		const claims = extractMarkdownClaims(
			[
				"---",
				"title: 前言",
				"tags: [a, b]",
				"---",
				"## 李哲",
				"- 主页: https://example.com",
				"- 链接: [文档](https://example.com)",
				`- 超长: ${"字".repeat(401)}`,
				"```",
				"- 围栏内: 忽略",
				"```",
				"~~~",
				"- 波浪围栏: 忽略",
				"~~~",
				"- 收尾: 保留",
			].join("\n"),
		);
		expect(claims).toEqual([
			{ subject: "李哲", predicate: "收尾", statement: "保留", confidence: 50 },
		]);
	});

	test("keeps an unterminated front matter block as body text", () => {
		expect(
			extractMarkdownClaims(["---", "## 甲", "- 键: 值域"].join("\n")),
		).toEqual([
			{ subject: "甲", predicate: "键", statement: "值域", confidence: 50 },
		]);
	});

	test("reads three-column tables, skipping header and separator rows", () => {
		const claims = extractMarkdownClaims(
			[
				"| subject | predicate | statement |",
				"| --- | --- | --- |",
				"| 李哲 | prefers | 简洁回答 |",
				"| 主体 | 谓词 | 关系 |",
				"| 名称 | 关系 | 内容 |",
				"| :--- | ---: | :---: |",
				"| 李哲 | 拆列 | 简洁 | 回答 |",
			].join("\n"),
		);
		expect(claims).toEqual([
			{
				subject: "李哲",
				predicate: "prefers",
				statement: "简洁回答",
				confidence: 50,
			},
			{
				subject: "李哲",
				predicate: "拆列",
				statement: "简洁 回答",
				confidence: 50,
			},
		]);
	});

	test("drops three-column rows missing a subject, predicate or statement", () => {
		expect(
			extractMarkdownClaims(
				[
					"|  | prefers | 简洁回答 |",
					"| 李哲 |  | 简洁回答 |",
					"| 李哲 | prefers |  |",
					"| 李哲 | prefers | x |",
				].join("\n"),
			),
		).toEqual([]);
	});

	test("reads two-column tables only under a heading", () => {
		const table = ["| --- | --- |", "| prefers | 简洁回答 |"].join("\n");
		expect(extractMarkdownClaims(table)).toEqual([]);
		expect(extractMarkdownClaims(`## 李哲\n${table}`)).toEqual([
			{
				subject: "李哲",
				predicate: "prefers",
				statement: "简洁回答",
				confidence: 50,
			},
		]);
	});

	test("caps one document at 200 claims", () => {
		const bullets = Array.from(
			{ length: 250 },
			(_, index) => `- 键${index}: 值${index}`,
		);
		expect(
			extractMarkdownClaims(["## 李哲", ...bullets].join("\n")),
		).toHaveLength(200);
		const rows = Array.from(
			{ length: 250 },
			(_, index) => `| 李哲${index} | prefers | 陈述${index} |`,
		);
		expect(extractMarkdownClaims(rows.join("\n"))).toHaveLength(200);
	});

	test("normalizes CRLF and strips inline markup", () => {
		expect(
			extractMarkdownClaims(
				"## **李哲**\r\n- `键`: **值**  与__更多__\r\n- 备注: 行尾\r",
			),
		).toEqual([
			{
				subject: "李哲",
				predicate: "键",
				statement: "值 与更多",
				confidence: 50,
			},
			{ subject: "李哲", predicate: "备注", statement: "行尾", confidence: 50 },
		]);
	});

	test("returns nothing for an empty document", () => {
		expect(extractMarkdownClaims("")).toEqual([]);
		expect(extractMarkdownClaims("\n\n  \n")).toEqual([]);
	});
});

describe("markdown document detection", () => {
	test("accepts markdown and plain-text extensions case-insensitively", () => {
		for (const path of [
			"notes.md",
			"notes.MD",
			"a/b/README.markdown",
			"a/b/README.mdown",
			"log.txt",
			"log.TXT",
		]) {
			expect(isMarkdownDocument(path, null)).toBe(true);
		}
	});

	test("accepts markdown and text/plain mime types", () => {
		expect(isMarkdownDocument("body.bin", "text/markdown")).toBe(true);
		expect(isMarkdownDocument("body.bin", "text/plain")).toBe(true);
		expect(isMarkdownDocument("body.bin", "TEXT/PLAIN")).toBe(true);
	});

	test("rejects other extensions and mime types", () => {
		expect(isMarkdownDocument("memory.json", "application/json")).toBe(false);
		expect(isMarkdownDocument("scan.pdf", "application/pdf")).toBe(false);
		expect(isMarkdownDocument("body.bin", null)).toBe(false);
		expect(isMarkdownDocument("body.bin", "text/html")).toBe(false);
	});
});
