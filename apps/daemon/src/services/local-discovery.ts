import type { Dirent } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, extname, join } from "node:path";
import { DEFAULT_EXTENSIONS, isSensitiveBasename } from "./source-service";

/**
 * Read-only metadata scan of the usual local export folders. Files are never
 * opened; only names, sizes and directory structure leave this module.
 */

const MAX_DEPTH = 3;
const MAX_ENTRIES = 400;
const MAX_FILES = 200;

const SKIP_DIRS = new Set([
	"node_modules",
	".git",
	".svn",
	".hg",
	".ssh",
	".aws",
	".gnupg",
	".config",
	".cache",
	".local",
	".venv",
	".next",
	".turbo",
	".pnpm-store",
	"__pycache__",
	"dist",
	"build",
	"target",
	"Library",
	"Applications",
	"Pictures",
	"Movies",
	"Music",
]);

export type LocalSkipReason =
	| "sensitive"
	| "unsupported"
	| "depth"
	| "limit"
	| null;

export interface LocalTreeNode {
	name: string;
	path: string;
	kind: "dir" | "file";
	ext: string | null;
	bytes: number | null;
	ingestable: boolean;
	skip: LocalSkipReason;
	children?: LocalTreeNode[];
}

export interface LocalDiscovery {
	scannedAt: number;
	roots: string[];
	nodes: LocalTreeNode[];
	files: number;
	dirs: number;
	documents: number;
	skippedSensitive: number;
	skippedUnsupported: number;
	truncated: boolean;
}

interface Counter {
	entries: number;
	files: number;
	dirs: number;
	documents: number;
	sensitive: number;
	unsupported: number;
	truncated: boolean;
}

function looksBinaryExt(ext: string): boolean {
	return [
		".png",
		".jpg",
		".jpeg",
		".gif",
		".webp",
		".heic",
		".pdf",
		".zip",
		".gz",
		".tar",
		".dmg",
		".pkg",
		".mp4",
		".mov",
		".mp3",
		".wav",
		".sqlite",
		".db",
		".bin",
		".lock",
	].includes(ext);
}

async function walk(
	dir: string,
	depth: number,
	counter: Counter,
): Promise<LocalTreeNode[]> {
	let entries: Dirent[];
	try {
		entries = await readdir(dir, { withFileTypes: true });
	} catch {
		return [];
	}
	const nodes: LocalTreeNode[] = [];
	entries.sort((left, right) => {
		if (left.isDirectory() !== right.isDirectory()) {
			return left.isDirectory() ? -1 : 1;
		}
		return left.name.localeCompare(right.name);
	});

	for (const entry of entries) {
		if (counter.entries >= MAX_ENTRIES || counter.files >= MAX_FILES) {
			counter.truncated = true;
			break;
		}
		if (entry.name.startsWith(".")) {
			counter.sensitive += 1;
			continue;
		}
		const full = join(dir, entry.name);
		if (entry.isSymbolicLink()) {
			continue;
		}

		if (entry.isDirectory()) {
			if (SKIP_DIRS.has(entry.name) || isSensitiveBasename(entry.name)) {
				counter.sensitive += 1;
				continue;
			}
			counter.entries += 1;
			counter.dirs += 1;
			if (depth >= MAX_DEPTH) {
				nodes.push({
					name: entry.name,
					path: full,
					kind: "dir",
					ext: null,
					bytes: null,
					ingestable: false,
					skip: "depth",
				});
				continue;
			}
			const children = await walk(full, depth + 1, counter);
			nodes.push({
				name: entry.name,
				path: full,
				kind: "dir",
				ext: null,
				bytes: null,
				ingestable: children.some((child) => child.ingestable),
				skip: null,
				children,
			});
			continue;
		}

		if (!entry.isFile()) {
			continue;
		}
		counter.entries += 1;
		counter.files += 1;
		const ext = extname(entry.name).toLowerCase();
		if (isSensitiveBasename(entry.name)) {
			counter.sensitive += 1;
			nodes.push({
				name: entry.name,
				path: full,
				kind: "file",
				ext,
				bytes: null,
				ingestable: false,
				skip: "sensitive",
			});
			continue;
		}
		const supported = DEFAULT_EXTENSIONS.includes(ext);
		if (!supported || looksBinaryExt(ext)) {
			counter.unsupported += 1;
			nodes.push({
				name: entry.name,
				path: full,
				kind: "file",
				ext,
				bytes: null,
				ingestable: false,
				skip: "unsupported",
			});
			continue;
		}
		let size: number | null = null;
		try {
			size = (await stat(full)).size;
		} catch {
			size = null;
		}
		counter.documents += 1;
		nodes.push({
			name: entry.name,
			path: full,
			kind: "file",
			ext,
			bytes: size,
			ingestable: true,
			skip: null,
		});
	}
	return nodes;
}

export async function discoverLocalTree(): Promise<LocalDiscovery> {
	const home = homedir();
	const roots = [
		join(home, "Desktop"),
		join(home, "Documents"),
		join(home, "Downloads"),
	];
	const counter: Counter = {
		entries: 0,
		files: 0,
		dirs: 0,
		documents: 0,
		sensitive: 0,
		unsupported: 0,
		truncated: false,
	};
	const nodes: LocalTreeNode[] = [];
	for (const root of roots) {
		try {
			await stat(root);
		} catch {
			continue;
		}
		const children = await walk(root, 1, counter);
		nodes.push({
			name: basename(root),
			path: root,
			kind: "dir",
			ext: null,
			bytes: null,
			ingestable: children.some((child) => child.ingestable),
			skip: null,
			children,
		});
	}
	return {
		scannedAt: Date.now(),
		roots: nodes.map((node) => node.path),
		nodes,
		files: counter.files,
		dirs: counter.dirs,
		documents: counter.documents,
		skippedSensitive: counter.sensitive,
		skippedUnsupported: counter.unsupported,
		truncated: counter.truncated,
	};
}
