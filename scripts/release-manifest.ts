import {
	copyFileSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { PRODUCT_VERSION } from "../packages/core/src/version.generated";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);

function flag(name: string): boolean {
	return args.includes(`--${name}`);
}

function option(name: string): string | undefined {
	const index = args.indexOf(`--${name}`);
	return index >= 0 ? args[index + 1] : undefined;
}

function repeated(name: string): string[] {
	const values: string[] = [];
	for (let index = 0; index < args.length; index += 1) {
		if (args[index] === `--${name}` && args[index + 1]) {
			values.push(args[index + 1]);
		}
	}
	return values;
}

const version = option("version") ?? PRODUCT_VERSION;
if (version !== PRODUCT_VERSION) {
	throw new Error(
		`Release version ${version} does not match product version ${PRODUCT_VERSION}. Bump the root package.json and run version:sync first.`,
	);
}

const baseUrl = (
	option("base-url") ?? process.env.CTXMOOR_RELEASE_BASE_URL
)?.replace(/\/$/, "");
if (!baseUrl) {
	throw new Error(
		"Pass --base-url or set CTXMOOR_RELEASE_BASE_URL, e.g. https://dl.example.com/ctxmoor.",
	);
}
const notes = option("notes") ?? "";

type Artifact = { platform: string; path: string };
const artifacts: Artifact[] = repeated("artifact").map((value) => {
	const separator = value.indexOf("=");
	if (separator <= 0) {
		throw new Error(`Invalid --artifact "${value}", expected platform=path`);
	}
	return {
		platform: value.slice(0, separator),
		path: value.slice(separator + 1),
	};
});

if (artifacts.length === 0) {
	const directory = join(
		repoRoot,
		"apps/web/src-tauri/target/release/bundle/macos",
	);
	if (existsSync(directory)) {
		const arch = process.arch === "arm64" ? "aarch64" : "x64";
		for (const file of readdirSync(directory)) {
			if (file.endsWith(".app.tar.gz")) {
				artifacts.push({
					platform: `darwin-${arch}`,
					path: join(directory, file),
				});
			}
		}
	}
}

if (artifacts.length === 0) {
	throw new Error(
		"No update artifacts found. Build the desktop app or pass --artifact <platform>=<path>.",
	);
}

const releaseDirectory = join(repoRoot, "dist/release");
const manifestPath = join(releaseDirectory, "latest.json");
if (existsSync(manifestPath) && !flag("force")) {
	const previous = JSON.parse(readFileSync(manifestPath, "utf8")) as {
		version?: string;
	};
	if (previous.version === version) {
		throw new Error(
			`latest.json already publishes ${version}. Re-run with --force to replace it.`,
		);
	}
}

const platforms: Record<string, { signature: string; url: string }> = {};
for (const artifact of artifacts) {
	const path = resolve(repoRoot, artifact.path);
	if (!existsSync(path)) {
		throw new Error(`Artifact not found: ${path}`);
	}
	if (statSync(path).size === 0) {
		throw new Error(`Artifact is empty: ${path}`);
	}
	const signaturePath = `${path}.sig`;
	if (!existsSync(signaturePath)) {
		throw new Error(
			`Missing signature ${signaturePath}. Build with TAURI_SIGNING_PRIVATE_KEY set.`,
		);
	}
	const signature = readFileSync(signaturePath, "utf8").trim();
	if (!signature) {
		throw new Error(`Signature is empty: ${signaturePath}`);
	}

	const targetDirectory = join(
		releaseDirectory,
		"artifacts",
		artifact.platform,
	);
	mkdirSync(targetDirectory, { recursive: true });
	const fileName = basename(path);
	copyFileSync(path, join(targetDirectory, fileName));

	platforms[artifact.platform] = {
		signature,
		url: `${baseUrl}/artifacts/${artifact.platform}/${fileName}`,
	};
}

mkdirSync(releaseDirectory, { recursive: true });
const manifest = {
	version,
	notes,
	pub_date: new Date().toISOString(),
	platforms,
};
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`Wrote ${manifestPath}`);
