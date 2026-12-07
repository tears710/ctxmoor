export interface ExtractedClaim {
	subject: string;
	predicate: string;
	statement: string;
	confidence: number;
}

const MAX_CLAIMS_PER_DOCUMENT = 200;
const DEFAULT_MARKDOWN_CONFIDENCE = 50;

function cleanInline(text: string): string {
	return text
		.replace(/`+/g, "")
		.replace(/\*\*?/g, "")
		.replace(/__+/g, "")
		.replace(/\s+/g, " ")
		.trim();
}

/** First key/value colon, ignoring URL schemes and `|` table separators. */
function splitKeyValue(
	line: string,
): { predicate: string; statement: string } | null {
	let index = -1;
	for (let cursor = 0; cursor < line.length; cursor += 1) {
		const char = line[cursor];
		if (char === "：") {
			index = cursor;
			break;
		}
		if (char === ":") {
			if (line[cursor + 1] === "/" && line[cursor + 2] === "/") {
				continue;
			}
			index = cursor;
			break;
		}
	}
	if (index <= 0) {
		return null;
	}
	const predicate = cleanInline(line.slice(0, index));
	const statement = cleanInline(line.slice(index + 1));
	if (
		!predicate ||
		predicate.length > 40 ||
		!statement ||
		statement.length < 2 ||
		statement.length > 400
	) {
		return null;
	}
	return { predicate, statement };
}

function isSeparatorRow(cells: string[]): boolean {
	return (
		cells.length > 0 &&
		cells.every((cell) => /^:?-{3,}:?$/.test(cell.replace(/\s+/g, "")))
	);
}

function isHeaderRow(cells: string[]): boolean {
	const first = cells[0]?.toLowerCase() ?? "";
	const second = cells[1]?.toLowerCase() ?? "";
	return (
		first === "subject" ||
		first === "主体" ||
		second === "predicate" ||
		second === "谓词" ||
		second === "关系"
	);
}

/**
 * Deterministic Markdown/TXT extraction. Supported shapes:
 * - `## Subject` heading, then `- predicate: statement` bullets;
 * - a bullet without a key becomes `note`;
 * - tables: `| subject | predicate | statement |` and two-column
 *   `| predicate | statement |` under a heading.
 * Code fences, front matter, tasks and freeform prose are ignored.
 */
export function extractMarkdownClaims(content: string): ExtractedClaim[] {
	const lines = content.replace(/\r\n?/g, "\n").split("\n");
	let start = 0;
	if (lines[0]?.trim() === "---") {
		const end = lines.findIndex(
			(line, index) => index > 0 && line.trim() === "---",
		);
		if (end > 0) {
			start = end + 1;
		}
	}
	const claims: ExtractedClaim[] = [];
	let subject: string | null = null;
	let inFence = false;
	for (let index = start; index < lines.length; index += 1) {
		const raw = lines[index] ?? "";
		const trimmed = raw.trim();
		if (/^(```|~~~)/.test(trimmed)) {
			inFence = !inFence;
			continue;
		}
		if (inFence || !trimmed) {
			continue;
		}
		const heading = /^(#{1,6})\s+(.*)$/.exec(trimmed);
		if (heading) {
			const level = heading[1]?.length ?? 0;
			if (level >= 2) {
				subject = cleanInline(heading[2] ?? "") || null;
			}
			continue;
		}
		if (trimmed.startsWith("|") && trimmed.endsWith("|")) {
			const cells = trimmed
				.split("|")
				.slice(1, -1)
				.map((cell) => cleanInline(cell));
			if (isSeparatorRow(cells) || isHeaderRow(cells)) {
				continue;
			}
			if (cells.length >= 3) {
				const [rowSubject, predicate, ...rest] = cells;
				const statement = rest.join(" ");
				if (rowSubject && predicate && statement.length >= 2) {
					claims.push({
						subject: rowSubject,
						predicate,
						statement,
						confidence: DEFAULT_MARKDOWN_CONFIDENCE,
					});
				}
			} else if (cells.length === 2 && subject) {
				const [predicate, statement] = cells;
				if (predicate && statement && statement.length >= 2) {
					claims.push({
						subject,
						predicate,
						statement,
						confidence: DEFAULT_MARKDOWN_CONFIDENCE,
					});
				}
			}
			if (claims.length >= MAX_CLAIMS_PER_DOCUMENT) {
				break;
			}
			continue;
		}
		const bullet = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/.exec(raw);
		if (!bullet || !subject) {
			continue;
		}
		let body = bullet[1]?.trim() ?? "";
		if (/^\[[ xX]\]\s*/.test(body)) {
			continue;
		}
		body = body.replace(/^\[[^\]\]]+\]\s*/, "");
		if (!body || body.length > 400 || body.includes("://")) {
			continue;
		}
		const keyValue = splitKeyValue(body);
		if (keyValue) {
			claims.push({
				subject,
				predicate: keyValue.predicate,
				statement: keyValue.statement,
				confidence: DEFAULT_MARKDOWN_CONFIDENCE,
			});
		} else if (body.length >= 4) {
			claims.push({
				subject,
				predicate: "note",
				statement: cleanInline(body),
				confidence: DEFAULT_MARKDOWN_CONFIDENCE,
			});
		}
		if (claims.length >= MAX_CLAIMS_PER_DOCUMENT) {
			break;
		}
	}
	return claims;
}

export function isMarkdownDocument(path: string, mime: string | null): boolean {
	const lower = path.toLowerCase();
	const type = (mime ?? "").toLowerCase();
	return (
		lower.endsWith(".md") ||
		lower.endsWith(".markdown") ||
		lower.endsWith(".mdown") ||
		lower.endsWith(".txt") ||
		type.includes("markdown") ||
		type === "text/plain"
	);
}
