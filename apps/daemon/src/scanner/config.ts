export class ConfigParseError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "ConfigParseError";
	}
}

export type JsonObject = Record<string, unknown>;

export function asObject(value: unknown): JsonObject | null {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return null;
	}
	return value as JsonObject;
}

/** Parses a config file that must contain a JSON object at the top level. */
export function parseJsonObject(text: string): JsonObject {
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch {
		throw new ConfigParseError("invalid JSON");
	}
	const object = asObject(parsed);
	if (!object) {
		throw new ConfigParseError("expected a JSON object");
	}
	return object;
}

export function stringField(
	source: JsonObject,
	key: string,
): string | undefined {
	const value = source[key];
	return typeof value === "string" ? value : undefined;
}

export function booleanField(
	source: JsonObject,
	key: string,
): boolean | undefined {
	const value = source[key];
	return typeof value === "boolean" ? value : undefined;
}

export function stringArrayField(
	source: JsonObject,
	key: string,
): string[] | undefined {
	const value = source[key];
	if (!Array.isArray(value)) {
		return undefined;
	}
	return value.filter((item): item is string => typeof item === "string");
}

export interface TomlDocument {
	root: JsonObject;
	tables: Record<string, JsonObject>;
}

function stripComment(line: string): string {
	let quote: string | null = null;
	for (let index = 0; index < line.length; index += 1) {
		const char = line[index];
		if (quote) {
			if (char === "\\" && quote === '"') {
				index += 1;
			} else if (char === quote) {
				quote = null;
			}
			continue;
		}
		if (char === '"' || char === "'") {
			quote = char;
		} else if (char === "#") {
			return line.slice(0, index);
		}
	}
	return line;
}

function splitTopLevel(text: string, separator: string): string[] {
	const parts: string[] = [];
	let current = "";
	let depth = 0;
	let quote: string | null = null;
	for (let index = 0; index < text.length; index += 1) {
		const char = text[index];
		if (quote) {
			current += char;
			if (char === "\\" && quote === '"') {
				index += 1;
				current += text[index] ?? "";
			} else if (char === quote) {
				quote = null;
			}
			continue;
		}
		if (char === '"' || char === "'") {
			quote = char;
			current += char;
		} else if (char === "[" || char === "{") {
			depth += 1;
			current += char;
		} else if (char === "]" || char === "}") {
			depth -= 1;
			current += char;
		} else if (char === separator && depth === 0) {
			parts.push(current);
			current = "";
		} else {
			current += char;
		}
	}
	if (quote !== null) {
		throw new ConfigParseError("unterminated string");
	}
	if (depth !== 0) {
		throw new ConfigParseError("unbalanced brackets");
	}
	parts.push(current);
	return parts;
}

function parseScalar(raw: string): unknown {
	const value = raw.trim();
	if (value === "") {
		throw new ConfigParseError("missing value");
	}
	if (value.startsWith('"')) {
		if (!value.endsWith('"') || value.length < 2) {
			throw new ConfigParseError("unterminated string");
		}
		try {
			return JSON.parse(value);
		} catch {
			throw new ConfigParseError("invalid string escape");
		}
	}
	if (value.startsWith("'")) {
		if (!value.endsWith("'") || value.length < 2) {
			throw new ConfigParseError("unterminated literal string");
		}
		return value.slice(1, -1);
	}
	if (value.startsWith("[")) {
		if (!value.endsWith("]")) {
			throw new ConfigParseError("unterminated array");
		}
		const inner = value.slice(1, -1).trim();
		if (inner === "") {
			return [];
		}
		return splitTopLevel(inner, ",").map((item) => parseScalar(item));
	}
	if (value === "true") {
		return true;
	}
	if (value === "false") {
		return false;
	}
	if (/^-?\d+(\.\d+)?$/.test(value)) {
		return Number(value);
	}
	throw new ConfigParseError(`unsupported value: ${value.slice(0, 24)}`);
}

/** Table headers use bare keys (`mcp_servers.github`), not TOML values. */
function parseTablePath(raw: string): string[] {
	return splitTopLevel(raw, ".").map((segment) => {
		const trimmed = segment.trim();
		if (trimmed.startsWith('"') || trimmed.startsWith("'")) {
			const parsed = parseScalar(trimmed);
			if (typeof parsed !== "string") {
				throw new ConfigParseError("malformed table name");
			}
			return parsed;
		}
		if (!/^[A-Za-z0-9_-]+$/.test(trimmed)) {
			throw new ConfigParseError("malformed table name");
		}
		return trimmed;
	});
}

/**
 * Minimal TOML reader covering what Codex writes for `mcp_servers`:
 * `[table]` headers, `key = value` with strings, booleans, numbers, arrays.
 * Anything outside that subset is rejected rather than silently guessed.
 */
export function parseToml(text: string): TomlDocument {
	const document: TomlDocument = { root: {}, tables: {} };
	let current: JsonObject = document.root;
	for (const rawLine of text.split(/\r?\n/)) {
		const line = stripComment(rawLine).trim();
		if (line === "") {
			continue;
		}
		if (line.startsWith("[")) {
			if (!line.endsWith("]") || line.startsWith("[[")) {
				throw new ConfigParseError("malformed table header");
			}
			const path = parseTablePath(line.slice(1, -1)).join(".");
			if (path === "") {
				throw new ConfigParseError("empty table header");
			}
			const table = document.tables[path] ?? {};
			document.tables[path] = table;
			current = table;
			continue;
		}
		const separator = line.indexOf("=");
		if (separator <= 0) {
			throw new ConfigParseError("expected key = value");
		}
		const key = line.slice(0, separator).trim();
		if (key === "" || !/^[A-Za-z0-9_-]+$/.test(key)) {
			throw new ConfigParseError("malformed key");
		}
		current[key] = parseScalar(line.slice(separator + 1));
	}
	return document;
}

export interface FrontMatter {
	attributes: Record<string, string>;
	body: string;
}

/** Reads the leading `---` YAML block of a SKILL.md; tolerant of absence. */
export function parseFrontMatter(text: string): FrontMatter {
	const normalized = text.replace(/^\uFEFF/, "");
	if (!normalized.startsWith("---")) {
		return { attributes: {}, body: normalized };
	}
	const end = normalized.indexOf("\n---", 3);
	if (end === -1) {
		return { attributes: {}, body: normalized };
	}
	const header = normalized.slice(3, end);
	const body = normalized.slice(end + 4);
	const attributes: Record<string, string> = {};
	for (const line of header.split(/\r?\n/)) {
		const separator = line.indexOf(":");
		if (separator <= 0) {
			continue;
		}
		const key = line.slice(0, separator).trim();
		const value = line
			.slice(separator + 1)
			.trim()
			.replace(/^["']|["']$/g, "");
		if (key !== "" && value !== "") {
			attributes[key] = value;
		}
	}
	return { attributes, body };
}
