export const PROTOCOL_VERSION = 1;
export const SUPPORTED_PROTOCOL_MIN = 1;
export const SUPPORTED_PROTOCOL_MAX = 1;

export type Surface = "desktop" | "daemon" | "cloud";

export type Capability =
	| "system.status"
	| "auth.session"
	| "context.sync.push"
	| "context.sync.pull";

export interface PeerDescriptor {
	surface: Surface;
	productVersion: string;
	protocolVersion: number;
	schemaVersion: number;
	capabilities: readonly Capability[];
}

export interface CompatIssue {
	code: "protocol_out_of_range" | "schema_ahead" | "missing_capability";
	detail: string;
}

export interface CompatRequirement {
	requires?: readonly Capability[];
}

export interface CompatResult {
	ok: boolean;
	issues: CompatIssue[];
	granted: Capability[];
}

export function checkCompat(
	local: PeerDescriptor,
	remote: PeerDescriptor,
	requirement: CompatRequirement = {},
): CompatResult {
	const issues: CompatIssue[] = [];
	if (
		remote.protocolVersion < SUPPORTED_PROTOCOL_MIN ||
		remote.protocolVersion > SUPPORTED_PROTOCOL_MAX
	) {
		issues.push({
			code: "protocol_out_of_range",
			detail: `remote protocol ${remote.protocolVersion} is outside ${SUPPORTED_PROTOCOL_MIN}..${SUPPORTED_PROTOCOL_MAX}`,
		});
	}
	if (remote.schemaVersion > local.schemaVersion) {
		issues.push({
			code: "schema_ahead",
			detail: `remote schema ${remote.schemaVersion} is newer than local ${local.schemaVersion}`,
		});
	}

	const granted = local.capabilities.filter((capability) =>
		remote.capabilities.includes(capability),
	);
	for (const capability of requirement.requires ?? []) {
		if (!granted.includes(capability)) {
			issues.push({
				code: "missing_capability",
				detail: `capability ${capability} is not available on both peers`,
			});
		}
	}

	return { ok: issues.length === 0, issues, granted };
}
