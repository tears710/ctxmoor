import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const releaseDirectory = join(repoRoot, "dist/release");
const manifestPath = join(releaseDirectory, "latest.json");

if (!existsSync(manifestPath)) {
	throw new Error(
		"dist/release/latest.json is missing. Run scripts/release-manifest.ts first.",
	);
}

const bucket = process.env.OSS_RELEASE_BUCKET;
if (!bucket) {
	throw new Error("OSS_RELEASE_BUCKET is required");
}
const prefix = (process.env.OSS_RELEASE_PREFIX ?? "ctxmoor").replace(
	/^\/+|\/+$/g,
	"",
);
const acl = process.env.OSS_RELEASE_ACL ?? "public-read";
const ossutil = process.env.OSSUTIL_BIN ?? "ossutil";

function upload(args: string[]) {
	const result = Bun.spawnSync({
		cmd: [ossutil, ...args],
		stdout: "inherit",
		stderr: "inherit",
	});
	if (result.exitCode !== 0) {
		throw new Error(
			`ossutil ${args[0]} failed with exit code ${result.exitCode}`,
		);
	}
}

upload([
	"cp",
	"-r",
	"-f",
	join(releaseDirectory, "artifacts"),
	`oss://${bucket}/${prefix}/`,
	"--acl",
	acl,
]);
upload([
	"cp",
	"-f",
	manifestPath,
	`oss://${bucket}/${prefix}/latest.json`,
	"--acl",
	acl,
]);
console.log(`Published ${prefix}/latest.json to oss://${bucket}/${prefix}/`);
