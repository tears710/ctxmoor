import { afterEach } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHarness, type Harness } from "./ctx5";

export interface TempLifecycle {
	harness(): Harness;
	tempDir(prefix: string): string;
}

/** Per-file harness and temp-dir registry, torn down after every test. */
export function tempLifecycle(): TempLifecycle {
	const harnesses: Harness[] = [];
	const dirs: string[] = [];
	afterEach(() => {
		for (const current of harnesses.splice(0)) current.close();
		for (const dir of dirs.splice(0))
			rmSync(dir, { recursive: true, force: true });
	});
	return {
		harness() {
			const created = createHarness();
			harnesses.push(created);
			return created;
		},
		tempDir(prefix: string) {
			const dir = mkdtempSync(join(tmpdir(), prefix));
			dirs.push(dir);
			return dir;
		},
	};
}
