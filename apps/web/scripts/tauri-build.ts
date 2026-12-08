import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const endpoint = process.env.CTXMOOR_UPDATER_ENDPOINT?.trim();
const args = ["x", "tauri", "build", ...process.argv.slice(2)];

if (endpoint) {
	const directory = mkdtempSync(join(tmpdir(), "ctxmoor-tauri-"));
	const configPath = join(directory, "tauri.release.json");
	writeFileSync(
		configPath,
		JSON.stringify({ plugins: { updater: { endpoints: [endpoint] } } }),
	);
	args.push("--config", configPath);
} else {
	console.warn(
		"[tauri-build] CTXMOOR_UPDATER_ENDPOINT is not set; this build will not ship an auto-update endpoint.",
	);
}

const result = Bun.spawnSync({
	cmd: ["bun", ...args],
	stdio: ["inherit", "inherit", "inherit"],
});

process.exit(result.exitCode ?? 1);
