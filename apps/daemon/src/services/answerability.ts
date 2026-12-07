import { type Scope, scopeVisible } from "@ctxmoor/core";
import type { DaemonDatabase } from "../db/client";
import { parseStringArray } from "../db/json";
import { memoryClaims } from "../db/schema";
import type { ContentCipher } from "./content-cipher";
import { type EntityDto, OntologyService } from "./ontology-service";
import { SourceService } from "./source-service";

/** Coverage at or above this can be answered without caveats. */
export const ANSWERABLE_COVERAGE = 0.8;
/** Below this, an external or write action needs a human even for G1/G2. */
export const PARTIAL_COVERAGE = 0.5;

const MAX_QUESTION_TOKENS = 120;
const MAX_VOCAB_CHARS = 2_000_000;
const MAX_MISSING = 12;
const MAX_MATCHED_TERMS = 20;

const STOPWORDS = new Set([
	"a",
	"an",
	"the",
	"and",
	"or",
	"of",
	"to",
	"in",
	"on",
	"for",
	"with",
	"by",
	"at",
	"from",
	"is",
	"are",
	"was",
	"were",
	"be",
	"been",
	"it",
	"this",
	"that",
	"these",
	"those",
	"what",
	"which",
	"who",
	"whom",
	"when",
	"where",
	"why",
	"how",
	"do",
	"does",
	"did",
	"can",
	"could",
	"should",
	"would",
	"will",
	"may",
	"might",
	"has",
	"have",
	"had",
	"not",
	"no",
	"yes",
	"please",
	"about",
	"as",
	"into",
	"than",
	"then",
	"there",
	"their",
	"its",
	"our",
	"your",
	"my",
	"me",
	"i",
	"we",
	"you",
	"he",
	"she",
	"they",
	"them",
	"us",
	"all",
	"any",
	"some",
]);

/** Particles that never sit inside a term; a bigram touching one is noise. */
const HARD_STOP_CHARS = new Set([
	"的",
	"了",
	"是",
	"在",
	"有",
	"和",
	"与",
	"及",
	"或",
	"我",
	"你",
	"他",
	"她",
	"它",
	"这",
	"那",
	"个",
	"些",
	"吗",
	"呢",
	"吧",
	"啊",
	"请",
	"帮",
	"把",
	"被",
	"就",
	"都",
	"也",
	"还",
	"又",
	"等",
	"之",
	"其",
	"啥",
	"怎",
	"谁",
	"哪",
	"几",
]);

/** Also dropped when a CJK run is a single char or an exact two-char word. */
const SOFT_STOP_CHARS = new Set([
	"中",
	"上",
	"下",
	"里",
	"看",
	"给",
	"对",
	"从",
	"到",
	"向",
	"于",
	"而",
	"但",
	"并",
	"很",
	"更",
	"最",
	"不",
	"没",
	"要",
	"能",
	"会",
	"可",
	"多",
	"少",
]);

const STOP_BIGRAMS = new Set([
	"什么",
	"怎么",
	"怎样",
	"如何",
	"哪些",
	"哪个",
	"为何",
	"是否",
	"这个",
	"那个",
	"我们",
	"你们",
	"他们",
	"可以",
	"能否",
	"一下",
	"关于",
	"对于",
	"以及",
	"还有",
	"一些",
	"这些",
	"那些",
	"多少",
	"的话",
	"时候",
	"现在",
	"然后",
	"因为",
	"所以",
	"但是",
	"如果",
	"已经",
	"没有",
	"不是",
]);

export type AnswerabilityVerdict = "answerable" | "partial" | "insufficient";

export interface AnswerabilityInput {
	question: string;
	/** Sources the caller may read; empty means nothing is authorized. */
	sourceIds: string[];
	/** Lease scopes; null skips ontology visibility filtering (tests only). */
	scopes: Scope[] | null;
}

export interface MatchedTerm {
	id: string;
	type: string;
	name: string;
	matchedOn: string;
	origin: "auto" | "manual";
}

/** What backs the matched terms: curated vs extracted, certified vs pending. */
export interface BasisSummary {
	terms: { total: number; curated: number; extracted: number };
	claims: { approved: number; candidate: number };
}

export interface AnswerabilityResult {
	coverage: number;
	verdict: AnswerabilityVerdict;
	matchedTerms: MatchedTerm[];
	basisSummary: BasisSummary;
	missing: string[];
	suggestion: string;
	sourcesScanned: number;
	tokens: number;
	matched: number;
}

/**
 * NFKC + lowercase, ASCII words as-is, CJK runs as bigrams. Bigrams touching a
 * particle are dropped so "项目的预算" does not inject "目的", while soft chars
 * stay inside terms such as 中国 and 上海.
 */
export function tokenize(text: string): string[] {
	const normalized = text.normalize("NFKC").toLowerCase();
	const tokens: string[] = [];
	for (const match of normalized.matchAll(/[a-z0-9][a-z0-9_.-]*/g)) {
		const word = match[0].replace(/[.-]+$/, "");
		if (word.length > 0 && !STOPWORDS.has(word)) tokens.push(word);
	}
	for (const match of normalized.matchAll(/[\u3400-\u9fff]+/g)) {
		const run = match[0];
		if (run.length <= 2) {
			const first = run.charAt(0);
			const second = run.charAt(1);
			const blocked =
				run.length === 1
					? HARD_STOP_CHARS.has(first) || SOFT_STOP_CHARS.has(first)
					: HARD_STOP_CHARS.has(first) ||
						HARD_STOP_CHARS.has(second) ||
						STOP_BIGRAMS.has(run);
			if (!blocked) tokens.push(run);
			continue;
		}
		for (let index = 0; index < run.length - 1; index += 1) {
			const bigram = run.slice(index, index + 2);
			if (
				HARD_STOP_CHARS.has(bigram.charAt(0)) ||
				HARD_STOP_CHARS.has(bigram.charAt(1)) ||
				STOP_BIGRAMS.has(bigram)
			) {
				continue;
			}
			tokens.push(bigram);
		}
	}
	return tokens;
}

function uniqueTokens(tokens: string[], limit: number): string[] {
	const seen = new Set<string>();
	const output: string[] = [];
	for (const token of tokens) {
		if (seen.has(token)) continue;
		seen.add(token);
		output.push(token);
		if (output.length >= limit) break;
	}
	return output;
}

function round(value: number): number {
	return Math.round(value * 1000) / 1000;
}

export interface AnswerabilityServiceOptions {
	db: DaemonDatabase;
	cipher?: ContentCipher;
	now?: () => number;
}

/**
 * Lexical answerability: does the content this lease may read cover the words
 * in the question? Deterministic and explainable, not a semantic judgement —
 * `missing` is the part a human should look at.
 */
export class AnswerabilityService {
	private readonly db: DaemonDatabase;
	private readonly cipher: ContentCipher | undefined;

	constructor(options: AnswerabilityServiceOptions) {
		this.db = options.db;
		this.cipher = options.cipher;
	}

	assess(input: AnswerabilityInput): AnswerabilityResult {
		const questionTokens = uniqueTokens(
			tokenize(input.question),
			MAX_QUESTION_TOKENS,
		);
		const vocabulary = new Set<string>();
		const sources = new SourceService({ db: this.db, cipher: this.cipher });
		let sourcesScanned = 0;
		let chars = 0;
		for (const sourceId of input.sourceIds) {
			if (chars >= MAX_VOCAB_CHARS) break;
			let documents: ReturnType<SourceService["documents"]>;
			try {
				documents = sources.documents(sourceId);
			} catch {
				continue;
			}
			sourcesScanned += 1;
			for (const document of documents) {
				const remaining = MAX_VOCAB_CHARS - chars;
				if (remaining <= 0) break;
				const content =
					document.content.length > remaining
						? document.content.slice(0, remaining)
						: document.content;
				chars += content.length;
				for (const token of tokenize(content)) vocabulary.add(token);
			}
		}

		const ontology = new OntologyService({ db: this.db });
		const entities = ontology.search({ limit: 2000 }, input.scopes);
		const matchedTerms = this.matchTerms(input.question, entities);
		for (const entity of entities) {
			for (const name of [entity.name, ...entity.aliases]) {
				for (const token of tokenize(name)) vocabulary.add(token);
			}
		}

		const total = questionTokens.length;
		const missing: string[] = [];
		let matched = 0;
		for (const token of questionTokens) {
			if (vocabulary.has(token)) {
				matched += 1;
			} else if (missing.length < MAX_MISSING) {
				missing.push(token);
			}
		}
		const coverage = total === 0 ? 0 : round(matched / total);
		const verdict = this.verdictOf(coverage, total);
		return {
			coverage,
			verdict,
			matchedTerms,
			basisSummary: this.basisOf(matchedTerms, input.scopes),
			missing,
			suggestion: this.suggestionOf(verdict, coverage, missing, sourcesScanned),
			sourcesScanned,
			tokens: total,
			matched,
		};
	}

	/**
	 * Claims are certified by status, terms by origin. Only claims whose subject
	 * names a matched term count; scope visibility uses the lease's scopes.
	 */
	private basisOf(
		matchedTerms: MatchedTerm[],
		scopes: Scope[] | null,
	): BasisSummary {
		const summary: BasisSummary = {
			terms: { total: matchedTerms.length, curated: 0, extracted: 0 },
			claims: { approved: 0, candidate: 0 },
		};
		for (const term of matchedTerms) {
			if (term.origin === "manual") summary.terms.curated += 1;
			else summary.terms.extracted += 1;
		}
		const names = matchedTerms.map((term) => term.name.toLowerCase());
		if (names.length === 0) return summary;
		const rows = this.db.select().from(memoryClaims).all();
		for (const row of rows) {
			if (row.status !== "approved" && row.status !== "candidate") continue;
			if (
				scopes !== null &&
				!scopeVisible(scopes, parseStringArray(row.scopesJson) as Scope[])
			) {
				continue;
			}
			const subject = row.subject.toLowerCase();
			const named = names.some(
				(name) => subject === name || subject.endsWith(`:${name}`),
			);
			if (!named) continue;
			if (row.status === "approved") summary.claims.approved += 1;
			else summary.claims.candidate += 1;
		}
		return summary;
	}

	private matchTerms(question: string, entities: EntityDto[]): MatchedTerm[] {
		const haystack = question.normalize("NFKC").toLowerCase();
		const output: MatchedTerm[] = [];
		for (const entity of entities) {
			const candidates = [entity.name, ...entity.aliases]
				.map((name) => name.normalize("NFKC").toLowerCase())
				.filter((name) => name.length >= 2);
			const matchedOn = candidates.find((name) => haystack.includes(name));
			if (!matchedOn) continue;
			output.push({
				id: entity.id,
				type: entity.type,
				name: entity.name,
				matchedOn,
				origin: entity.origin,
			});
			if (output.length >= MAX_MATCHED_TERMS) break;
		}
		return output;
	}

	private verdictOf(coverage: number, tokens: number): AnswerabilityVerdict {
		if (tokens === 0) return "insufficient";
		if (coverage >= ANSWERABLE_COVERAGE) return "answerable";
		if (coverage >= PARTIAL_COVERAGE) return "partial";
		return "insufficient";
	}

	private suggestionOf(
		verdict: AnswerabilityVerdict,
		coverage: number,
		missing: string[],
		sourcesScanned: number,
	): string {
		if (sourcesScanned === 0) {
			return "这份授权下没有可读取的资料来源，无法判断；先接入来源再问。";
		}
		if (verdict === "answerable") {
			return "已授权的资料覆盖了问题里的主要概念，可以作答。";
		}
		if (missing.length === 0) {
			return "问题里没有可检索的实词，请补充具体对象再问。";
		}
		if (verdict === "partial") {
			return `覆盖率 ${Math.round(coverage * 100)}%，这些概念没有找到证据：${missing.join("、")}。回答时请标注不确定，或先补充资料。`;
		}
		return `已授权的资料没有覆盖：${missing.join("、")}。先接入相关来源，或请用户换个问法。`;
	}
}
