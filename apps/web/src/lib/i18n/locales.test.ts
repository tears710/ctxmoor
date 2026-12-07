import { describe, expect, test } from "bun:test";

import { en } from "./locales/en";
import { zhCN } from "./locales/zh-CN";

function flatten(
	value: Record<string, unknown>,
	prefix = "",
): Map<string, string> {
	const out = new Map<string, string>();
	for (const [key, entry] of Object.entries(value)) {
		const path = prefix ? `${prefix}.${key}` : key;
		if (typeof entry === "string") {
			out.set(path, entry);
		} else if (entry && typeof entry === "object") {
			for (const [nested, text] of flatten(
				entry as Record<string, unknown>,
				path,
			)) {
				out.set(nested, text);
			}
		}
	}
	return out;
}

function placeholders(text: string): string[] {
	return [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
}

const zh = flatten(zhCN as unknown as Record<string, unknown>);
const english = flatten(en as unknown as Record<string, unknown>);

describe("i18n dictionaries", () => {
	test("zh-CN and en expose the same keys", () => {
		expect([...english.keys()].sort()).toEqual([...zh.keys()].sort());
	});

	test("no translation is empty", () => {
		// English keeps the hero tail empty; the accent already ends the sentence.
		const optionalEmpty = new Set(["landing.heroTitleTail"]);
		for (const [key, text] of [...zh, ...english]) {
			if (optionalEmpty.has(key)) continue;
			expect(text.trim(), key).not.toBe("");
		}
	});

	test("interpolation placeholders match across locales", () => {
		for (const [key, text] of zh) {
			expect(placeholders(english.get(key) ?? ""), key).toEqual(
				placeholders(text),
			);
		}
	});
});
