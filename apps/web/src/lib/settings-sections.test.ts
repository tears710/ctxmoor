import { describe, expect, test } from "bun:test";

import { filterSettingsSections, SETTINGS_SECTIONS } from "./settings-sections";

describe("settings section search", () => {
	test("returns every section for an empty query", () => {
		expect(filterSettingsSections("   ")).toEqual([...SETTINGS_SECTIONS]);
	});

	test("matches English keywords and titles", () => {
		expect(filterSettingsSections("dark").map((section) => section.id)).toEqual(
			["appearance"],
		);
		expect(
			filterSettingsSections("privacy").map((section) => section.id),
		).toEqual([]);
	});

	test("matches Chinese keywords", () => {
		expect(filterSettingsSections("反馈").map((section) => section.id)).toEqual(
			["feedback"],
		);
		expect(filterSettingsSections("验证").map((section) => section.id)).toEqual(
			["account"],
		);
	});

	test("is case-insensitive and searches descriptions", () => {
		expect(
			filterSettingsSections("COMPATIBILITY").map((section) => section.id),
		).toEqual(["about"]);
	});

	test("returns an empty list when nothing matches", () => {
		expect(filterSettingsSections("kubernetes")).toEqual([]);
	});
});
