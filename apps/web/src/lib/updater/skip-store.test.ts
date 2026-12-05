import { describe, expect, test } from "bun:test";

import {
	addSkippedVersion,
	isVersionSkipped,
	readSkippedVersions,
} from "./skip-store";

function createStorage(seed: Record<string, string> = {}) {
	const data = new Map(Object.entries(seed));
	return {
		getItem: (key: string) => data.get(key) ?? null,
		setItem: (key: string, value: string) => {
			data.set(key, value);
		},
		removeItem: (key: string) => {
			data.delete(key);
		},
	};
}

describe("skipped versions", () => {
	test("reads an empty store", () => {
		expect(readSkippedVersions(createStorage())).toEqual([]);
	});

	test("migrates the legacy single-version key", () => {
		const storage = createStorage({
			"ctxmoor.updater.skippedVersion": "0.1.1",
		});
		expect(readSkippedVersions(storage)).toEqual(["0.1.1"]);
		expect(storage.getItem("ctxmoor.updater.skippedVersion")).toBeNull();
		expect(isVersionSkipped("0.1.1", storage)).toBe(true);
	});

	test("deduplicates and keeps the newest sixteen versions", () => {
		const storage = createStorage();
		for (let index = 0; index < 20; index += 1) {
			addSkippedVersion(`0.1.${index}`, storage);
		}
		addSkippedVersion("0.1.19", storage);
		const versions = readSkippedVersions(storage);
		expect(versions).toHaveLength(16);
		expect(versions.at(-1)).toBe("0.1.19");
		expect(versions).not.toContain("0.1.0");
	});

	test("ignores malformed payloads", () => {
		const storage = createStorage({
			"ctxmoor.updater.skippedVersions": "{not json",
		});
		expect(readSkippedVersions(storage)).toEqual([]);
	});
});
