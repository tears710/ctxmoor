import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { memoryClaims, ontologyEntities } from "../src/db/schema";
import { AnswerabilityService, tokenize } from "../src/services/answerability";
import { SourceService } from "../src/services/source-service";
import { type Harness, START } from "./fixtures/ctx5";
import { tempLifecycle } from "./fixtures/lifecycle";

const lifecycle = tempLifecycle();
let sourceSeq = 0;

async function ingestedSource(h: Harness, content: string): Promise<string> {
	const dir = lifecycle.tempDir("ctxmoor-answerable-");
	writeFileSync(join(dir, "brief.md"), content);
	const sources = new SourceService({ db: h.db, now: h.clock.now });
	const source = sources.create({
		kind: "local_file",
		name: `answerability-${++sourceSeq}`,
		config: { path: dir },
		scopes: ["source:local:notes"],
	});
	await sources.sync(source.id);
	return source.id;
}

function addEntity(
	h: Harness,
	input: { type: string; name: string; aliases: string[] },
): void {
	h.db
		.insert(ontologyEntities)
		.values({
			id: `entity_${input.name}`,
			type: input.type,
			name: input.name,
			aliasesJson: JSON.stringify(input.aliases),
			attributesJson: "{}",
			scopesJson: JSON.stringify(["source:local:notes"]),
			sourceId: null,
			documentId: null,
			evidenceRef: null,
			origin: "manual",
			createdAt: START,
			updatedAt: START,
		})
		.run();
}

function addClaim(
	h: Harness,
	input: { subject: string; status: "approved" | "candidate" },
): void {
	h.db
		.insert(memoryClaims)
		.values({
			id: `claim_${input.subject}_${input.status}_${h.clock.now()}`,
			subject: input.subject,
			predicate: "launch_time",
			scopeKey: "notes",
			scopesJson: JSON.stringify(["source:local:notes"]),
			statementCipher: "cipher",
			statementPreview: `${input.subject} launch`,
			normalizedHash: `${input.subject}-${input.status}`,
			confidence: 80,
			origin: "document",
			status: input.status,
			supersedesId: null,
			supersededById: null,
			decidedAt: null,
			decidedBy: null,
			decisionNote: null,
			createdAt: START,
			updatedAt: START,
		})
		.run();
}

function assess(h: Harness, question: string, sourceIds: string[]) {
	return new AnswerabilityService({ db: h.db }).assess({
		question,
		sourceIds,
		scopes: null,
	});
}

describe("answerability tokenizer", () => {
	test("drops stopwords and splits CJK into bigrams", async () => {
		expect(tokenize("What was revenue in June 2015?")).toEqual([
			"revenue",
			"june",
			"2015",
		]);
		expect(tokenize("项目的预算是多少")).toEqual(["项目", "预算"]);
		expect(tokenize("上海 中国 预算")).toEqual(["上海", "中国", "预算"]);
	});
});

describe("answerability assess", () => {
	test("marks a covered question answerable", async () => {
		const h = lifecycle.harness();
		const sourceId = await ingestedSource(
			h,
			"GitHub issues are tracked in the GitHub repository. Revenue is recognized monthly.",
		);
		const result = assess(h, "github issues", [sourceId]);
		expect(result.coverage).toBe(1);
		expect(result.verdict).toBe("answerable");
		expect(result.sourcesScanned).toBe(1);
	});

	test("reports uncovered concepts instead of guessing", async () => {
		const h = lifecycle.harness();
		const sourceId = await ingestedSource(
			h,
			"GitHub issues live in the repository.",
		);
		const result = assess(h, "广告投放回报", [sourceId]);
		expect(result.coverage).toBe(0);
		expect(result.verdict).toBe("insufficient");
		expect(result.missing).toContain("广告");
		expect(result.suggestion).toContain("广告");
	});

	test("reports zero sources when nothing is authorized", async () => {
		const h = lifecycle.harness();
		const result = assess(h, "github issues", []);
		expect(result.coverage).toBe(0);
		expect(result.sourcesScanned).toBe(0);
		expect(result.suggestion).toContain("没有可读取的资料来源");
	});

	test("links ontology entities mentioned in the question", async () => {
		const h = lifecycle.harness();
		const sourceId = await ingestedSource(h, "Apollo is the launch codename.");
		addEntity(h, {
			type: "project",
			name: "Apollo",
			aliases: ["阿波罗"],
		});
		addClaim(h, { subject: "Apollo", status: "approved" });
		addClaim(h, { subject: "project:Apollo", status: "candidate" });
		addClaim(h, { subject: "Apollox", status: "approved" });
		const result = assess(h, "阿波罗 上线时间", [sourceId]);
		expect(result.matchedTerms.map((term) => term.name)).toContain("Apollo");
		expect(result.matchedTerms[0]?.matchedOn).toBe("阿波罗");
		expect(result.matchedTerms[0]?.origin).toBe("manual");
		expect(result.basisSummary.terms).toEqual({
			total: 1,
			curated: 1,
			extracted: 0,
		});
		expect(result.basisSummary.claims).toEqual({
			approved: 1,
			candidate: 1,
		});
	});
});
