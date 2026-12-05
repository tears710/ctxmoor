const STORAGE_KEY = "ctxmoor.updater.skippedVersions";
const LEGACY_KEY = "ctxmoor.updater.skippedVersion";
const MAX_SKIPPED_VERSIONS = 16;

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function defaultStorage(): StorageLike | null {
	try {
		return window.localStorage;
	} catch {
		return null;
	}
}

function parseVersions(raw: string | null): string[] {
	if (!raw) return [];
	try {
		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		return parsed.filter((value): value is string => typeof value === "string");
	} catch {
		return [];
	}
}

export function readSkippedVersions(
	storage: StorageLike | null = defaultStorage(),
): string[] {
	if (!storage) return [];
	const versions = parseVersions(storage.getItem(STORAGE_KEY));
	const legacy = storage.getItem(LEGACY_KEY);
	const merged = [...new Set([...versions, ...(legacy ? [legacy] : [])])];
	if (legacy) {
		storage.removeItem(LEGACY_KEY);
		storage.setItem(STORAGE_KEY, JSON.stringify(merged));
	}
	return merged.slice(-MAX_SKIPPED_VERSIONS);
}

export function isVersionSkipped(
	version: string,
	storage: StorageLike | null = defaultStorage(),
): boolean {
	return readSkippedVersions(storage).includes(version);
}

export function addSkippedVersion(
	version: string,
	storage: StorageLike | null = defaultStorage(),
): void {
	if (!storage) return;
	const next = [
		...readSkippedVersions(storage).filter((value) => value !== version),
		version,
	].slice(-MAX_SKIPPED_VERSIONS);
	storage.setItem(STORAGE_KEY, JSON.stringify(next));
}
