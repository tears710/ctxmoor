import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ImChannelProvider } from "../src/db/schema";
import {
	detectImClients,
	type ImDetection,
} from "../src/services/im-discovery";
import type { CommandResult, CommandRunner } from "../src/services/im-service";

const CLIENT_ORDER: ImChannelProvider[] = [
	"dingtalk",
	"feishu",
	"wechat_work",
	"wechat_official",
];
const BRIDGE_ORDER = ["dingtalk_dws", "feishu_cli", "wechat_linux"] as const;
const DOCKER_ARGS = ["ps", "-a", "--format", "{{.Names}}\t{{.Image}}"];
const MODULE_PATH = join(import.meta.dir, "../src/services/im-discovery.ts");

interface Call {
	file: string;
	args: string[];
	timeoutMs?: number;
}

let root: string;
let bin: string;
let home: string;
let calls: Call[];
let results: Map<string, CommandResult>;
let originalPath: string | undefined;

function ok(stdout: string): CommandResult {
	return { code: 0, stdout, stderr: "", timedOut: false };
}

function failed(): CommandResult {
	return { code: 1, stdout: "", stderr: "boom", timedOut: false };
}

/** Keyed by binary basename so `docker`, `dws` and `lark-cli` script apart. */
const runner: CommandRunner = async (file, args, options) => {
	calls.push({ file, args, timeoutMs: options?.timeoutMs });
	const key = file.split("/").pop() ?? file;
	return results.get(key) ?? failed();
};

function writeBinary(name: string): string {
	const path = join(bin, name);
	writeFileSync(path, "#!/bin/sh\nexit 0\n");
	return path;
}

function writeDwsPluginVersion(version: string, withBinary = true): string {
	const dir = join(
		home,
		".qoder-cn",
		"plugins",
		"cache",
		"qoder-marketplace",
		"dingtalk",
		version,
	);
	mkdirSync(dir, { recursive: true });
	const path = join(dir, "bin", "dws");
	if (withBinary) {
		mkdirSync(join(dir, "bin"), { recursive: true });
		writeFileSync(path, "#!/bin/sh\nexit 0\n");
	}
	return path;
}

function writeBundle(name: string, version: string | null): string {
	const contents = join(home, "Applications", name, "Contents");
	mkdirSync(contents, { recursive: true });
	const plist =
		version === null
			? "<plist><dict><key>CFBundleName</key><string>x</string></dict></plist>"
			: `<plist><dict><key>CFBundleShortVersionString</key><string>${version}</string></dict></plist>`;
	writeFileSync(join(contents, "Info.plist"), plist);
	return join(home, "Applications", name);
}

/**
 * `os.homedir()` is fixed at process start, so the home-relative probes (Qoder
 * plugin cache, `~/Applications`) only see a fixture home in a child process.
 */
function detectInChild(
	scripted: Record<string, CommandResult> = {},
): ImDetection[] {
	const source = `
		const { detectImClients } = await import(${JSON.stringify(MODULE_PATH)});
		const results = JSON.parse(process.env.CTXMOOR_IM_RESULTS ?? "{}");
		const run = async (file) => {
			const key = file.split("/").pop() ?? file;
			return results[key] ?? { code: 1, stdout: "", stderr: "", timedOut: false };
		};
		process.stdout.write(JSON.stringify(await detectImClients(run)));
	`;
	const proc = Bun.spawnSync({
		cmd: [process.execPath, "-e", source],
		cwd: process.cwd(),
		env: {
			...process.env,
			HOME: home,
			PATH: bin,
			CTXMOOR_IM_RESULTS: JSON.stringify(scripted),
		},
		stdout: "pipe",
		stderr: "pipe",
	});
	if (proc.exitCode !== 0) {
		throw new Error(`child detection failed: ${proc.stderr.toString()}`);
	}
	return JSON.parse(proc.stdout.toString()) as ImDetection[];
}

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "ctxmoor-im-discovery-"));
	bin = join(root, "bin");
	home = join(root, "home");
	mkdirSync(bin, { recursive: true });
	mkdirSync(home, { recursive: true });
	calls = [];
	results = new Map();
	originalPath = process.env.PATH;
	process.env.PATH = bin;
});

afterEach(() => {
	if (originalPath === undefined) {
		delete process.env.PATH;
	} else {
		process.env.PATH = originalPath;
	}
	rmSync(root, { recursive: true, force: true });
});

function entry(list: ImDetection[], provider: ImChannelProvider): ImDetection {
	const found = list.find((item) => item.provider === provider);
	if (!found) {
		throw new Error(`missing detection for ${provider}`);
	}
	return found;
}

describe("IM discovery shape", () => {
	test("lists bridges before clients, dedupes providers and never infers login", async () => {
		const list = await detectImClients(runner);
		expect(list.map((item) => item.provider)).toEqual([
			...BRIDGE_ORDER,
			...CLIENT_ORDER,
		]);
		expect(list.every((item) => item.login === "unknown")).toBe(true);
		for (const provider of CLIENT_ORDER) {
			const item = entry(list, provider);
			expect(item.installed).toBe(item.path !== null);
		}
		expect(entry(list, "dingtalk_dws").label).toBe("钉钉 DWS CLI");
		expect(entry(list, "feishu_cli").label).toBe("飞书 CLI");
		expect(entry(list, "wechat_linux").label).toBe("微信 Linux 容器");
	});

	test("reports every bridge absent on a clean home and PATH", () => {
		const list = detectInChild();
		const labels: Record<(typeof BRIDGE_ORDER)[number], string> = {
			dingtalk_dws: "钉钉 DWS CLI",
			feishu_cli: "飞书 CLI",
			wechat_linux: "微信 Linux 容器",
		};
		for (const provider of BRIDGE_ORDER) {
			expect(entry(list, provider)).toEqual({
				provider,
				label: labels[provider],
				installed: false,
				path: null,
				version: null,
				login: "unknown",
			});
		}
	});
});

describe("DWS CLI discovery", () => {
	test("reads the version from JSON and probes with a 4s timeout", async () => {
		const path = writeBinary("dws");
		results.set("dws", ok('{"version":"1.4.2","other":1}'));
		expect(entry(await detectImClients(runner), "dingtalk_dws")).toEqual({
			provider: "dingtalk_dws",
			label: "钉钉 DWS CLI",
			installed: true,
			path,
			version: "1.4.2",
			login: "unknown",
		});
		expect(calls).toContainEqual({
			file: path,
			args: ["version", "-f", "json"],
			timeoutMs: 4_000,
		});
	});

	test("prefers the PATH binary over the Qoder plugin cache", () => {
		const path = writeBinary("dws");
		writeDwsPluginVersion("9.9.9");
		const item = entry(
			detectInChild({ dws: ok('{"version":"1.4.2"}') }),
			"dingtalk_dws",
		);
		expect(item.path).toBe(path);
		expect(item.version).toBe("1.4.2");
	});

	test("keeps the binary installed but version-less when the probe is unusable", async () => {
		const path = writeBinary("dws");
		for (const result of [
			failed(),
			ok("not json"),
			ok('{"version":""}'),
			ok('{"version":5}'),
			ok("[]"),
		]) {
			calls = [];
			results.set("dws", result);
			const item = entry(await detectImClients(runner), "dingtalk_dws");
			expect(item.installed).toBe(true);
			expect(item.path).toBe(path);
			expect(item.version).toBeNull();
		}
	});

	test("falls back to the numerically newest Qoder plugin version", () => {
		writeDwsPluginVersion("1.9.0");
		const newest = writeDwsPluginVersion("1.10.0");
		writeDwsPluginVersion("2.0.0", false);
		const item = entry(
			detectInChild({ dws: ok('{"version":"1.10.0"}') }),
			"dingtalk_dws",
		);
		expect(item.path).toBe(newest);
		expect(item.installed).toBe(true);
		expect(item.version).toBe("1.10.0");
	});

	test("ignores a plugin cache directory without a dws binary", () => {
		writeDwsPluginVersion("1.0.0", false);
		expect(entry(detectInChild(), "dingtalk_dws").installed).toBe(false);
	});
});

describe("Feishu CLI discovery", () => {
	test("prefers lark-cli over feishu and lark and keeps the first output line", async () => {
		const path = writeBinary("lark-cli");
		writeBinary("feishu");
		writeBinary("lark");
		results.set("lark-cli", ok("lark-cli 1.2.3\nsecond line\n"));
		expect(entry(await detectImClients(runner), "feishu_cli")).toEqual({
			provider: "feishu_cli",
			label: "飞书 CLI",
			installed: true,
			path,
			version: "lark-cli 1.2.3",
			login: "unknown",
		});
		expect(calls).toContainEqual({
			file: path,
			args: ["--version"],
			timeoutMs: 4_000,
		});
	});

	test("falls back to the feishu binary and truncates long version lines", async () => {
		writeBinary("feishu");
		results.set("feishu", ok(`${"v".repeat(100)}\nrest`));
		const item = entry(await detectImClients(runner), "feishu_cli");
		expect(item.path).toBe(join(bin, "feishu"));
		expect(item.version).toBe("v".repeat(60));
	});

	test("reports a blank version line as null", async () => {
		writeBinary("lark");
		results.set("lark", ok("   \n"));
		const item = entry(await detectImClients(runner), "feishu_cli");
		expect(item.installed).toBe(true);
		expect(item.version).toBeNull();
	});

	test("reports a failed version probe as null without hiding the binary", async () => {
		const path = writeBinary("lark-cli");
		results.set("lark-cli", failed());
		const item = entry(await detectImClients(runner), "feishu_cli");
		expect(item.installed).toBe(true);
		expect(item.path).toBe(path);
		expect(item.version).toBeNull();
	});
});

describe("WeChat container discovery", () => {
	test("matches by name or image, case-insensitively", async () => {
		results.set(
			"docker",
			ok("web\tnginx:latest\nWeChat-Bridge\tghcr.io/foo/wechat:1.2\n"),
		);
		expect(entry(await detectImClients(runner), "wechat_linux")).toEqual({
			provider: "wechat_linux",
			label: "微信 Linux 容器",
			installed: true,
			path: "WeChat-Bridge",
			version: "ghcr.io/foo/wechat:1.2",
			login: "unknown",
		});

		results.set("docker", ok("wxbot\tWeChat/Linux:1.0"));
		const byImage = entry(await detectImClients(runner), "wechat_linux");
		expect(byImage.installed).toBe(true);
		expect(byImage.path).toBe("wxbot");
		expect(byImage.version).toBe("WeChat/Linux:1.0");
	});

	test("probes docker ps with the name/image format and a 4s timeout", async () => {
		await detectImClients(runner);
		expect(calls).toContainEqual({
			file: "docker",
			args: DOCKER_ARGS,
			timeoutMs: 4_000,
		});
	});

	test("reports no container when nothing matches", async () => {
		results.set("docker", ok("web\tnginx:latest\n\ndb\tpostgres:16"));
		expect(entry(await detectImClients(runner), "wechat_linux")).toEqual({
			provider: "wechat_linux",
			label: "微信 Linux 容器",
			installed: false,
			path: null,
			version: null,
			login: "unknown",
		});
	});

	test("keeps a matched container name without an image column", async () => {
		results.set("docker", ok("wechat-only"));
		const item = entry(await detectImClients(runner), "wechat_linux");
		expect(item.installed).toBe(true);
		expect(item.path).toBe("wechat-only");
		expect(item.version).toBeNull();
	});

	test("treats a failing docker probe as no container", async () => {
		results.set("docker", {
			code: 127,
			stdout: "",
			stderr: "no docker",
			timedOut: false,
		});
		expect(entry(await detectImClients(runner), "wechat_linux").installed).toBe(
			false,
		);
	});
});

describe("desktop client bundles", () => {
	const systemFeishu = [
		"/Applications/Feishu.app",
		"/Applications/Lark.app",
	].some((path) => existsSync(path));

	test.skipIf(systemFeishu)(
		"dedupes Feishu/Lark into one row and reads the bundle version",
		() => {
			const feishu = writeBundle("Feishu.app", "7.1.0");
			writeBundle("Lark.app", "9.9.9");
			const list = detectInChild();
			expect(list.filter((item) => item.provider === "feishu")).toHaveLength(1);
			expect(entry(list, "feishu")).toEqual({
				provider: "feishu",
				label: "飞书",
				installed: true,
				path: feishu,
				version: "7.1.0",
				login: "unknown",
			});
		},
	);

	test.skipIf(systemFeishu)(
		"falls back to Lark.app when Feishu.app is absent",
		() => {
			const lark = writeBundle("Lark.app", "9.9.9");
			const item = entry(detectInChild(), "feishu");
			expect(item.path).toBe(lark);
			expect(item.version).toBe("9.9.9");
		},
	);

	test.skipIf(existsSync("/Applications/WXWork.app"))(
		"reports a null version when the plist has no short version string",
		() => {
			const bundle = writeBundle("WXWork.app", null);
			const item = entry(detectInChild(), "wechat_work");
			expect(item.installed).toBe(true);
			expect(item.path).toBe(bundle);
			expect(item.version).toBeNull();
		},
	);
});
