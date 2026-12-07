import { isTauri } from "@/lib/desktop";
import { translateCurrent } from "@/lib/i18n";
import type { ContextSnapshot } from "./mock-data";

/**
 * Real daemon client for the `/context/*` screens (CTX-8). The daemon exposes
 * one read-only projection so every screen renders from the same live data;
 * `VITE_CTXMOOR_DAEMON_URL` points at the loopback daemon.
 */
export const DEFAULT_DAEMON_URL = "http://127.0.0.1:8787";
const REMOTE_STORAGE_KEY = "ctxmoor-remote";

export interface RemoteDaemonConfig {
	url: string;
	token: string;
}

function remoteUrlAllowed(url: URL): boolean {
	if (url.protocol === "https:") return true;
	return (
		url.protocol === "http:" &&
		(url.hostname === "127.0.0.1" ||
			url.hostname === "::1" ||
			url.hostname === "localhost")
	);
}

export function readRemoteConfig(): RemoteDaemonConfig | null {
	try {
		const raw = window.localStorage.getItem(REMOTE_STORAGE_KEY);
		if (!raw) return null;
		const parsed = JSON.parse(raw) as Partial<RemoteDaemonConfig>;
		if (typeof parsed.url !== "string" || typeof parsed.token !== "string") {
			return null;
		}
		if (!parsed.url.trim() || !parsed.token.trim()) return null;
		const url = new URL(parsed.url);
		if (!remoteUrlAllowed(url)) return null;
		return { url: url.toString().replace(/\/$/, ""), token: parsed.token };
	} catch {
		return null;
	}
}

export function saveRemoteConfig(config: RemoteDaemonConfig): void {
	const url = new URL(config.url);
	if (!remoteUrlAllowed(url)) {
		throw new Error(translateCurrent("daemon.httpsRequired"));
	}
	window.localStorage.setItem(
		REMOTE_STORAGE_KEY,
		JSON.stringify({
			url: url.toString().replace(/\/$/, ""),
			token: config.token,
		}),
	);
}

export function clearRemoteConfig(): void {
	window.localStorage.removeItem(REMOTE_STORAGE_KEY);
}

export function daemonUrl(): string {
	const remote = readRemoteConfig();
	if (remote) return remote.url;
	const configured = import.meta.env.VITE_CTXMOOR_DAEMON_URL as
		| string
		| undefined;
	return (configured ?? DEFAULT_DAEMON_URL).replace(/\/$/, "");
}

/** MCP endpoint the console hands to Agent clients (personal or Agent Keys). */
export function mcpEndpoint(): string {
	return `${daemonUrl()}/mcp`;
}

/** Remote mode talks straight to the tunnel URL; local mode uses the proxy. */
function apiBase(): string {
	const remote = readRemoteConfig();
	if (remote) return remote.url;
	return isTauri() ? daemonUrl() : "/context-api";
}

interface TrpcEnvelope<T> {
	result?: { data: T };
	error?: { message?: string; data?: { code?: string } };
}

export type AgentKind = "qoder" | "claude_code" | "codex";

export interface AgentDto {
	id: string;
	kind: AgentKind;
	name: string;
	version: string | null;
	configPath: string | null;
	status: "active" | "paused";
	lastSeenAt: number | null;
	createdAt: number;
	hasKey: boolean;
}

export interface AgentSnippet {
	agentId: string;
	kind: AgentKind;
	configPath: string;
	endpoint: string;
	snippet: string;
	maskedKey: string;
}

export interface IssuedAgentKey {
	agent: AgentDto;
	/** Plaintext key; the daemon returns it exactly once. */
	key: string;
	snippet: AgentSnippet;
}

export function isAgentKind(value: unknown): value is AgentKind {
	return value === "qoder" || value === "claude_code" || value === "codex";
}

function describeError(body: TrpcEnvelope<unknown> | null, status: number) {
	const detail = body?.error?.message ?? body?.error?.data?.code ?? "";
	return translateCurrent("daemon.requestFailed", {
		status,
		detail: detail ? ` · ${detail}` : "",
	});
}

async function trpcRequest<T>(
	path: string,
	init: { method: "GET" | "POST"; input?: unknown },
): Promise<T> {
	const url = new URL(`${apiBase()}/trpc/${path}`, window.location.origin);
	if (init.method === "GET") {
		url.searchParams.set("input", JSON.stringify(init.input ?? {}));
	}
	const remote = readRemoteConfig();
	const headers: Record<string, string> = {
		"content-type": "application/json",
	};
	if (remote) {
		headers.authorization = `Bearer ${remote.token}`;
	}
	let response: Response;
	try {
		response = await fetch(url, {
			method: init.method,
			headers,
			credentials: remote ? "omit" : "include",
			cache: "no-store",
			body:
				init.method === "POST" ? JSON.stringify(init.input ?? {}) : undefined,
		});
	} catch {
		throw new Error(
			translateCurrent("daemon.unreachable", { url: daemonUrl() }),
		);
	}
	const body = (await response
		.json()
		.catch(() => null)) as TrpcEnvelope<T> | null;
	if (response.status === 401) {
		if (remote) {
			throw new Error(translateCurrent("daemon.remoteTokenInvalid"));
		}
		if (typeof window !== "undefined") {
			window.location.assign(
				`/login?next=${encodeURIComponent(window.location.pathname)}`,
			);
		}
		throw new Error(translateCurrent("daemon.sessionExpired"));
	}
	if (response.status === 403) {
		const detail = body?.error?.message ?? "";
		throw new Error(
			detail.includes("scope")
				? translateCurrent("daemon.scopeInsufficient", { detail })
				: translateCurrent("daemon.ownerRequired"),
		);
	}
	if (!body || body.error || !body.result) {
		throw new Error(describeError(body, response.status));
	}
	return body.result.data;
}

export interface OwnerStatus {
	bound: boolean;
	isOwner: boolean;
	requiresConfirmation: boolean;
}

export function fetchOwnerStatus(): Promise<OwnerStatus> {
	return trpcRequest<OwnerStatus>("owner.status", { method: "GET" });
}

export function bindOwner(code: string): Promise<OwnerStatus> {
	return trpcRequest<OwnerStatus>("owner.bind", {
		method: "POST",
		input: { code },
	});
}

export function fetchDaemonSnapshot(): Promise<ContextSnapshot> {
	return trpcRequest<ContextSnapshot>("console.snapshot", { method: "GET" });
}

/** Daemon liveness through the console proxy (remote mode targets the tunnel). */
export async function fetchDaemonHealth(): Promise<boolean> {
	try {
		const response = await fetch(`${apiBase()}/healthz`, { cache: "no-store" });
		if (!response.ok) return false;
		const body = (await response.json().catch(() => null)) as {
			status?: string;
		} | null;
		return body?.status === "ok";
	} catch {
		return false;
	}
}

export function startDaemonScan(): Promise<unknown> {
	return trpcRequest("scan.start", { method: "POST" });
}

export function onboardScan(scanId: string): Promise<{
	scanId: string;
	report: { agents: number; skills: number; mcp: number; skipped: number };
	ontology: { entities: number; relations: number; errors: string[] };
}> {
	return trpcRequest("scan.onboard", { method: "POST", input: { id: scanId } });
}

export interface ScanImportSelector {
	kind: "skill" | "mcp" | "memory" | "knowledge";
	client: string;
	name: string;
	configPath: string | null;
}

export interface ScanImportResult {
	scanId: string;
	report: {
		imported: {
			skills: string[];
			mcp: string[];
			memory: string[];
			knowledge: string[];
		};
		skipped: string[];
		errors: string[];
	};
	ontology: { entities: number; relations: number; errors: string[] };
}

export function importScanCandidates(
	scanId: string,
	candidates: ScanImportSelector[],
): Promise<ScanImportResult> {
	return trpcRequest<ScanImportResult>("scan.import", {
		method: "POST",
		input: { id: scanId, candidates },
	});
}

export function deprecateCapability(
	capabilityType: "skill" | "mcp",
	capabilityId: string,
): Promise<unknown> {
	return trpcRequest("capabilities.deprecate", {
		method: "POST",
		input: { capabilityType, capabilityId },
	});
}

export function activateCapability(
	capabilityType: "skill" | "mcp",
	capabilityId: string,
): Promise<unknown> {
	return trpcRequest("capabilities.activate", {
		method: "POST",
		input: { capabilityType, capabilityId },
	});
}

export type RegisterCapabilityInput =
	| {
			type: "skill";
			name: string;
			version: string;
			sourcePath: string;
			manifest?: Record<string, unknown>;
			compatibleAgents?: string[];
	  }
	| {
			type: "mcp";
			name: string;
			version: string;
			transport: "stdio" | "http";
			endpoint?: string | null;
			command?: Record<string, unknown> | null;
			ownerAgentId?: string | null;
	  };

/** Manual registration for capabilities no agent scan discovered. */
export function registerCapability(
	input: RegisterCapabilityInput,
): Promise<unknown> {
	return trpcRequest("capabilities.register", { method: "POST", input });
}

export function fetchAgents(): Promise<AgentDto[]> {
	return trpcRequest<AgentDto[]>("agents.list", { method: "GET" });
}

export function registerAgent(input: {
	kind: AgentKind;
	name: string;
	version?: string | null;
	configPath?: string | null;
}): Promise<AgentDto> {
	return trpcRequest<AgentDto>("agents.register", {
		method: "POST",
		input,
	});
}

export function issueAgentKey(agentId: string): Promise<IssuedAgentKey> {
	return trpcRequest<IssuedAgentKey>("agents.issueKey", {
		method: "POST",
		input: { agentId },
	});
}

/** Masked snippet for display; the key itself is never returned here. */
export function fetchAgentSnippet(agentId: string): Promise<AgentSnippet> {
	return trpcRequest<AgentSnippet>("agents.snippet", {
		method: "GET",
		input: { agentId },
	});
}

export function pauseAgent(agentId: string): Promise<AgentDto> {
	return trpcRequest<AgentDto>("agents.pause", {
		method: "POST",
		input: { agentId },
	});
}

export function resumeAgent(agentId: string): Promise<AgentDto> {
	return trpcRequest<AgentDto>("agents.resume", {
		method: "POST",
		input: { agentId },
	});
}

export type PersonalTokenScope = "read" | "write" | "govern";

export interface PersonalTokenDto {
	id: string;
	name: string;
	prefix: string;
	scopes: PersonalTokenScope[];
	status: "active" | "revoked";
	expiresAt: number;
	lastUsedAt: number | null;
	createdAt: number;
}

export interface IssuedPersonalToken {
	token: PersonalTokenDto;
	/** Plaintext secret; the daemon returns it exactly once. */
	secret: string;
}

export function fetchPersonalTokens(): Promise<PersonalTokenDto[]> {
	return trpcRequest<PersonalTokenDto[]>("personalTokens.list", {
		method: "GET",
	});
}

export function createPersonalToken(input: {
	name: string;
	scope: PersonalTokenScope;
	expiryDays: 30 | 90 | 365;
}): Promise<IssuedPersonalToken> {
	return trpcRequest<IssuedPersonalToken>("personalTokens.create", {
		method: "POST",
		input,
	});
}

export function revokePersonalToken(id: string): Promise<PersonalTokenDto> {
	return trpcRequest<PersonalTokenDto>("personalTokens.revoke", {
		method: "POST",
		input: { id },
	});
}

export type GrantMode = "allow" | "readonly" | "draft" | "deny";
export type CapabilityType = "skill" | "mcp" | "credential" | "source";

export interface PackDto {
	id: string;
	task: string;
	persona: string | null;
	templateId: string | null;
	scopes: string[];
	capabilityRefs: string[];
	grantIds: string[];
	sourceRefs: string[];
	ttlSeconds: number;
	tokenBudget: number;
	status: "draft" | "preview" | "active" | "expired" | "revoked";
	activatedAt: number | null;
	expiresAt: number | null;
	effectiveScopes: string[];
	estimatedTokens: number | null;
	createdAt: number;
	updatedAt: number;
}

export interface PackPreviewResult {
	packId: string;
	task: string;
	status: PackDto["status"];
	packScopes: string[];
	effectiveScopes: string[];
	allowed: boolean;
	estimatedTokens: number;
	tokenBudget: number;
	ttlSeconds: number;
	capabilities: Array<{
		capabilityType: CapabilityType;
		capabilityId: string;
		mode: GrantMode | null;
		allowed: boolean;
		scopes: string[];
		reasons: string[];
	}>;
	sources: Array<{
		sourceId: string;
		grantId: string | null;
		name: string;
		kind: string;
		client: string | null;
		entryCount: number;
		totalBytes: number;
		contentIngested: boolean;
		allowed: boolean;
		scopes: string[];
		reasons: string[];
	}>;
}

export interface GrantDto {
	id: string;
	agentId: string;
	capabilityType: CapabilityType;
	capabilityId: string;
	mode: GrantMode;
	scopes: string[];
	expiresAt: number | null;
	status: "active" | "revoked";
	version: number;
}

export interface CredentialDto {
	id: string;
	provider: string;
	keychainService: string;
	keychainAccount: string;
	handlePrefix: string;
	scopes: string[];
	ttlSeconds: number;
	rotationDueAt: number | null;
	status: "active" | "revoked";
}

export interface CreatePackInput {
	task: string;
	persona?: string | null;
	templateId?: string | null;
	scopes: string[];
	capabilityRefs?: string[];
	grantIds?: string[];
	sourceRefs?: string[];
	ttlSeconds?: number;
	tokenBudget?: number;
}

export function createPack(input: CreatePackInput): Promise<PackDto> {
	return trpcRequest<PackDto>("packs.create", { method: "POST", input });
}

export function previewPack(packId: string): Promise<PackPreviewResult> {
	return trpcRequest<PackPreviewResult>("packs.preview", {
		method: "POST",
		input: { packId },
	});
}

export function activatePack(packId: string): Promise<PackDto> {
	return trpcRequest<PackDto>("packs.activate", {
		method: "POST",
		input: { packId },
	});
}

export function revokePack(packId: string): Promise<PackDto> {
	return trpcRequest<PackDto>("packs.revoke", {
		method: "POST",
		input: { packId },
	});
}

export function upsertGrant(input: {
	agentId: string;
	capabilityType: CapabilityType;
	capabilityId: string;
	mode: GrantMode;
	scopes: string[];
	expiresAt?: number | null;
}): Promise<GrantDto> {
	return trpcRequest<GrantDto>("grants.upsert", { method: "POST", input });
}

export function revokeGrant(id: string): Promise<GrantDto> {
	return trpcRequest<GrantDto>("grants.revoke", {
		method: "POST",
		input: { id },
	});
}

export function createCredential(input: {
	provider: string;
	secret: string;
	scopes: string[];
	ttlSeconds: number;
}): Promise<CredentialDto> {
	return trpcRequest<CredentialDto>("credentials.create", {
		method: "POST",
		input,
	});
}

export function rotateCredential(input: {
	id: string;
	secret: string;
}): Promise<CredentialDto> {
	return trpcRequest<CredentialDto>("credentials.rotate", {
		method: "POST",
		input,
	});
}

export function revokeCredential(id: string): Promise<CredentialDto> {
	return trpcRequest<CredentialDto>("credentials.revoke", {
		method: "POST",
		input: { id },
	});
}

export function replayAudit(
	traceId: string,
): Promise<{ traceId: string; events: ContextSnapshot["audit"] }> {
	return trpcRequest("audit.replay", { method: "GET", input: { traceId } });
}

export interface AuditExportPackage {
	schemaVersion: number;
	exportedAt: number;
	audit: ContextSnapshot["audit"];
	evidence: ContextSnapshot["evidence"];
}

/** Redacted evidence package for offline review (US-18). */
export function fetchAuditExport(): Promise<AuditExportPackage> {
	return trpcRequest("audit.export", { method: "GET", input: {} });
}

export type ActionStatus =
	| "pending"
	| "approved"
	| "denied"
	| "executing"
	| "executed"
	| "failed"
	| "unknown"
	| "cancelled";

export interface ActionDto {
	id: string;
	agentId: string;
	actionType: string;
	target: string | null;
	payload: Record<string, unknown>;
	riskLevel: "g1" | "g2" | "g3";
	status: ActionStatus;
	decidedBy: string | null;
	decidedAt: number | null;
	receipt: Record<string, unknown> | null;
	executedAt: number | null;
	executionError: string | null;
	createdAt: number;
}

export function fetchActions(
	input: { status?: ActionStatus; agentId?: string; limit?: number } = {},
): Promise<ActionDto[]> {
	return trpcRequest("actions.list", { method: "GET", input });
}

export function decideAction(
	id: string,
	decision: "approved" | "denied",
): Promise<ActionDto> {
	return trpcRequest("actions.decide", {
		method: "POST",
		input: { id, decision },
	});
}

export function executeAction(id: string): Promise<ActionDto> {
	return trpcRequest("actions.execute", {
		method: "POST",
		input: { id },
	});
}

export type ExportKind = "source" | "pack";

export interface ExportPackage {
	schemaVersion: 1;
	kind: ExportKind;
	targetId: string;
	exportedAt: number;
	redaction: "preview-only";
	content: Record<string, unknown>;
	integrity: { algorithm: "sha256"; hash: string; bytes: number };
}

export interface ExportShareDto {
	id: string;
	kind: ExportKind;
	targetId: string;
	exportHash: string;
	actor: string;
	channel: string | null;
	recipient: string | null;
	note: string | null;
	createdAt: number;
}

export function createExport(
	kind: ExportKind,
	id: string,
): Promise<ExportPackage> {
	return trpcRequest("exports.create", {
		method: "GET",
		input: { kind, id },
	});
}

export function shareExport(input: {
	kind: ExportKind;
	targetId: string;
	exportHash: string;
	channel?: string;
	recipient?: string;
	note?: string;
}): Promise<ExportShareDto> {
	return trpcRequest("exports.share", { method: "POST", input });
}

export function fetchExportShares(
	filter: { kind?: ExportKind; targetId?: string; limit?: number } = {},
): Promise<ExportShareDto[]> {
	return trpcRequest("exports.listShares", { method: "GET", input: filter });
}

export type EvaluationVerdict = "pass" | "warn" | "blocked" | "insufficient";

export interface EvaluationIssue {
	kind:
		| "stale_claim"
		| "conflict"
		| "deleted_source"
		| "stale_evidence"
		| "scope_escape"
		| "feedback_conflict"
		| "feedback_insufficient";
	claimId?: string;
	sourceId?: string;
	ref?: string;
}

export interface EvaluationMetrics {
	versionId: string;
	version: number;
	claimCount: number;
	approvedCount: number;
	evidenceCovered: number;
	evidenceCoverage: number;
	staleClaims: number;
	conflictGroups: number;
	deletedSources: number;
	staleEvidence: number;
	scopeEscapes: number;
	tokenEstimate: number;
	feedback: {
		reported: number;
		adopted: number;
		conflict: number;
		insufficient: number;
		confirmed: number;
		disputed: number;
		confirmedConflicts: number;
		confirmedInsufficient: number;
	};
	issues: EvaluationIssue[];
}

export interface EvaluationDto {
	id: string;
	packId: string;
	versionId: string;
	baselineVersionId: string | null;
	verdict: EvaluationVerdict;
	metrics: EvaluationMetrics;
	comparison: {
		baselineVersionId: string;
		deltas: Record<string, number>;
		regressions: string[];
	} | null;
	createdBy: string;
	createdAt: number;
}

export function runPackEvaluation(input: {
	versionId: string;
	baselineVersionId?: string;
	minClaims?: number;
}): Promise<EvaluationDto> {
	return trpcRequest("evaluations.run", { method: "POST", input });
}

export function fetchEvaluations(
	filter: { packId?: string; versionId?: string; limit?: number } = {},
): Promise<EvaluationDto[]> {
	return trpcRequest("evaluations.list", { method: "GET", input: filter });
}

export interface EvaluationGate {
	versionId: string;
	verdict: EvaluationVerdict | "unverified";
	allowed: boolean;
	hardBlocked: boolean;
	reasons: string[];
	evaluationId: string | null;
}

export function fetchEvaluationGate(
	versionId: string,
): Promise<EvaluationGate> {
	return trpcRequest("evaluations.gate", {
		method: "GET",
		input: { versionId },
	});
}

export interface CitationFeedbackDto {
	id: string;
	agentId: string;
	packId: string;
	leaseId: string | null;
	sourceId: string | null;
	snapshotId: string | null;
	claimId: string | null;
	path: string | null;
	query: string | null;
	outcome: "adopted" | "conflict" | "insufficient";
	note: string | null;
	status: "reported" | "confirmed" | "disputed";
	decidedBy: string | null;
	decidedAt: number | null;
	createdAt: number;
}

export function fetchCitationFeedback(
	filter: {
		packId?: string;
		claimId?: string;
		status?: "reported" | "confirmed" | "disputed";
		limit?: number;
	} = {},
): Promise<CitationFeedbackDto[]> {
	return trpcRequest("feedback.list", { method: "GET", input: filter });
}

export function decideCitationFeedback(
	id: string,
	decision: "confirmed" | "disputed",
): Promise<CitationFeedbackDto> {
	return trpcRequest("feedback.decide", {
		method: "POST",
		input: { id, decision },
	});
}

export type PersonaVersionStatus =
	| "proposed"
	| "trial"
	| "active"
	| "archived"
	| "rejected";

export interface PersonaVersionDto {
	id: string;
	twinId: string;
	version: number;
	content: string;
	status: PersonaVersionStatus;
	parentVersionId: string | null;
	note: string | null;
	proposedBy: string;
	decidedBy: string | null;
	decidedAt: number | null;
	trialStartedAt: number | null;
	createdAt: number;
}

export function fetchPersonaVersions(
	twinId: string,
): Promise<PersonaVersionDto[]> {
	return trpcRequest("personas.list", { method: "GET", input: { twinId } });
}

export function proposePersonaVersion(input: {
	twinId: string;
	content: string;
	note?: string;
}): Promise<PersonaVersionDto> {
	return trpcRequest("personas.propose", { method: "POST", input });
}

export function decidePersonaVersion(
	id: string,
	action: "approve" | "accept" | "reject",
): Promise<PersonaVersionDto> {
	return trpcRequest(`personas.${action}`, {
		method: "POST",
		input: { id },
	});
}

export function rollbackPersonaVersion(
	twinId: string,
): Promise<PersonaVersionDto> {
	return trpcRequest("personas.rollback", {
		method: "POST",
		input: { twinId },
	});
}

/* ------------------------------------------------------------------ */
/* Sources: local files and cookie-bridged external systems.           */
/* ------------------------------------------------------------------ */

export type SourceKind =
	| "local_file"
	| "cookie_http"
	| "agent_memory"
	| "agent_knowledge"
	| "knowledge_base"
	| "derived";
export type SourceStatus = "active" | "paused" | "error" | "deleted";

export interface SourceDto {
	id: string;
	kind: SourceKind;
	name: string;
	scopes: string[];
	status: SourceStatus;
	credentialId: string | null;
	lastSyncedAt: number | null;
	lastError: string | null;
	deletedAt: number | null;
	documentCount: number;
	configSummary: {
		path?: string;
		url?: string;
		extensions?: string[];
		root?: string;
		scope?: string;
		client?: string;
		provider?: string;
		workspaceId?: string;
		agentId?: string;
		entryCount?: number;
		totalBytes?: number;
		contentIngested?: boolean;
	};
	createdAt: number;
}

export interface SourceDocumentDto {
	id: string;
	sourceId: string;
	path: string;
	mime: string | null;
	bytes: number;
	hash: string;
	currentVersionId: string | null;
	content: string;
	fetchedAt: number;
}

export interface SourceVersionDto {
	id: string;
	sourceId: string;
	documentId: string | null;
	path: string;
	version: number;
	hash: string;
	bytes: number;
	mime: string | null;
	keyLocator: string;
	keyVersion: number;
	status: "active" | "pending_delete";
	createdAt: number;
	isCurrent: boolean;
}

export interface SourceDeleteReport {
	sourceId: string;
	deletedAt: number;
	revokedGrants: number;
}

export interface SourcePurgeReport {
	sourceId: string;
	documents: number;
	versions: number;
	detachedPacks: number;
}

export interface SourceSyncReport {
	sourceId: string;
	documents: number;
	removed: number;
	versions: number;
	errors: string[];
}

export function fetchSources(includeDeleted = false): Promise<SourceDto[]> {
	return trpcRequest("sources.list", {
		method: "GET",
		input: includeDeleted ? { includeDeleted: true } : {},
	});
}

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

/** Metadata-only scan of ~/Desktop, ~/Documents and ~/Downloads. */
export function discoverLocalTree(): Promise<LocalDiscovery> {
	return trpcRequest("sources.discoverLocal", { method: "GET" });
}

export function fetchSourceDocuments(
	sourceId: string,
	includeContent = false,
): Promise<SourceDocumentDto[]> {
	return trpcRequest("sources.documents", {
		method: "GET",
		input: { id: sourceId, includeContent },
	});
}

export function createCookieSource(input: {
	name: string;
	url: string;
	scopes: string[];
	cookies: string;
	headers?: Record<string, string>;
	ttlSeconds?: number;
}): Promise<SourceDto> {
	return trpcRequest("sources.createCookie", { method: "POST", input });
}

export function createLocalSource(input: {
	name: string;
	path: string;
	extensions?: string[];
	scopes: string[];
}): Promise<SourceDto> {
	return trpcRequest("sources.createLocal", { method: "POST", input });
}

export type KnowledgeProvider =
	| "obsidian"
	| "dingtalk_doc"
	| "feishu_doc"
	| "qmind"
	| "bailian"
	| "ima";

export interface KnowledgeProviderStatus {
	provider: KnowledgeProvider;
	label: string;
	mode: "local" | "cli" | "http" | "mcp";
	ready: boolean;
	detail: string;
	requires: string[];
}

export interface CreateKnowledgeBaseInput {
	name: string;
	provider: KnowledgeProvider;
	path?: string;
	extensions?: string[];
	workspaceId?: string;
	folderId?: string;
	maxDocs?: number;
	command?: string;
	args?: string[];
	notebookId?: string;
	endpoint?: string;
	agentId?: string;
	queries?: string[];
	apiKeyEnv?: string;
	scopes: string[];
}

export interface KnowledgeTargetOption {
	id: string;
	name: string;
}

export interface KnowledgeDiscovery {
	obsidian: KnowledgeTargetOption[];
	ima: KnowledgeTargetOption[];
	dingtalk: KnowledgeTargetOption[];
	feishu: KnowledgeTargetOption[];
	qmind: { command: string | null };
	bailian: {
		workspaceId: string | null;
		apiKeyEnv: string;
		queries: string[];
	};
	errors: string[];
}

export function fetchKnowledgeProviders(): Promise<KnowledgeProviderStatus[]> {
	return trpcRequest("sources.knowledgeProviders", { method: "GET" });
}

export function fetchKnowledgeDiscovery(): Promise<KnowledgeDiscovery> {
	return trpcRequest("sources.knowledgeDiscovery", { method: "GET" });
}

export function createKnowledgeBaseSource(
	input: CreateKnowledgeBaseInput,
): Promise<SourceDto> {
	return trpcRequest("sources.createKnowledgeBase", {
		method: "POST",
		input,
	});
}

export function syncSource(sourceId: string): Promise<SourceSyncReport> {
	return trpcRequest("sources.sync", {
		method: "POST",
		input: { id: sourceId },
	});
}

export function pauseSource(sourceId: string): Promise<SourceDto> {
	return trpcRequest("sources.pause", {
		method: "POST",
		input: { id: sourceId },
	});
}

export function resumeSource(sourceId: string): Promise<SourceDto> {
	return trpcRequest("sources.resume", {
		method: "POST",
		input: { id: sourceId },
	});
}

/** Soft delete: hides the source and revokes grants; ciphertext is retained. */
export function deleteSource(sourceId: string): Promise<SourceDeleteReport> {
	return trpcRequest("sources.delete", {
		method: "POST",
		input: { id: sourceId },
	});
}

/** Physical purge after soft delete: ciphertext, rows and pack refs are gone. */
export function purgeSource(sourceId: string): Promise<SourcePurgeReport> {
	return trpcRequest("sources.purge", {
		method: "POST",
		input: { id: sourceId },
	});
}

export function fetchSourceVersions(
	sourceId: string,
	path?: string,
): Promise<SourceVersionDto[]> {
	return trpcRequest("sources.versions", {
		method: "GET",
		input: { id: sourceId, ...(path ? { path } : {}) },
	});
}

export function fetchSourceVersionContent(
	versionId: string,
): Promise<{ version: SourceVersionDto; content: string }> {
	return trpcRequest("sources.versionContent", {
		method: "GET",
		input: { versionId },
	});
}

export function restoreSourceVersion(
	sourceId: string,
	versionId: string,
): Promise<SourceDocumentDto> {
	return trpcRequest("sources.restoreVersion", {
		method: "POST",
		input: { id: sourceId, versionId },
	});
}

/* ------------------------------------------------------------------ */
/* Claims and memory packs: merge/dedupe -> frozen versions -> packs.  */
/* ------------------------------------------------------------------ */

export type ClaimStatus =
	| "candidate"
	| "approved"
	| "rejected"
	| "superseded"
	| "stale";

export interface ClaimEvidenceDto {
	id: string;
	sourceId: string;
	snapshotId: string;
	evidenceRef: string;
	contentHash: string;
	quotePreview: string | null;
}

export interface ClaimDto {
	id: string;
	subject: string;
	predicate: string;
	scopes: string[];
	scopeKey: string;
	statementPreview: string;
	confidence: number;
	origin: "document" | "manual";
	status: ClaimStatus;
	supersedesId: string | null;
	supersededById: string | null;
	evidenceCount: number;
	decidedAt: number | null;
	decidedBy: string | null;
	decisionNote: string | null;
	createdAt: number;
	updatedAt: number;
}

export interface ClaimDetailDto extends ClaimDto {
	statement: string;
	evidence: ClaimEvidenceDto[];
}

export interface ClaimDeriveReport {
	sources: number;
	extracted: number;
	created: number;
	merged: number;
	skipped: number;
	errors: string[];
}

export interface SimilarClaimDto {
	id: string;
	subject: string;
	predicate: string;
	scopeKey: string;
	statementPreview: string;
	status: ClaimStatus;
	evidenceCount: number;
}

export interface SimilarClaimPairDto {
	score: number;
	left: SimilarClaimDto;
	right: SimilarClaimDto;
}

export interface ConflictClaimDto {
	id: string;
	statementPreview: string;
	status: ClaimStatus;
	evidenceCount: number;
}

export interface ClaimConflictGroupDto {
	subject: string;
	predicate: string;
	scopeKey: string;
	claims: ConflictClaimDto[];
}

export function fetchSimilarClaims(input?: {
	scopeKey?: string;
	threshold?: number;
	limit?: number;
}): Promise<SimilarClaimPairDto[]> {
	return trpcRequest("claims.similar", { method: "GET", input: input ?? {} });
}

export function fetchClaimConflicts(input?: {
	scopeKey?: string;
}): Promise<ClaimConflictGroupDto[]> {
	return trpcRequest("claims.conflicts", {
		method: "GET",
		input: input ?? {},
	});
}

export function mergeClaims(
	targetId: string,
	sourceId: string,
): Promise<ClaimDto> {
	return trpcRequest("claims.merge", {
		method: "POST",
		input: { targetId, sourceId },
	});
}

export function deriveClaims(sourceId?: string): Promise<ClaimDeriveReport> {
	return trpcRequest("claims.derive", {
		method: "POST",
		input: sourceId ? { sourceId } : {},
	});
}

export function fetchClaims(filter?: {
	status?: ClaimStatus;
	scopeKey?: string;
	subject?: string;
	limit?: number;
}): Promise<ClaimDto[]> {
	return trpcRequest("claims.list", {
		method: "GET",
		input: filter ?? {},
	});
}

export function fetchClaim(id: string): Promise<ClaimDetailDto> {
	return trpcRequest("claims.get", { method: "GET", input: { id } });
}

export function approveClaim(
	id: string,
	input: { supersedesId?: string | null; note?: string | null } = {},
): Promise<ClaimDto> {
	return trpcRequest("claims.approve", {
		method: "POST",
		input: { id, ...input },
	});
}

export function rejectClaim(
	id: string,
	note?: string | null,
): Promise<ClaimDto> {
	return trpcRequest("claims.reject", { method: "POST", input: { id, note } });
}

export function retractClaim(
	id: string,
	note?: string | null,
): Promise<ClaimDto> {
	return trpcRequest("claims.retract", {
		method: "POST",
		input: { id, note },
	});
}

export function reopenClaim(id: string): Promise<ClaimDto> {
	return trpcRequest("claims.reopen", { method: "POST", input: { id } });
}

export interface MemoryPackDto {
	id: string;
	name: string;
	description: string | null;
	scopes: string[];
	scopeKey: string;
	status: "active" | "archived" | "deleted";
	currentVersionId: string | null;
	channelSourceId: string | null;
	deletedAt: number | null;
	createdAt: number;
	updatedAt: number;
}

export interface MemoryPackFollowDto {
	packId: string;
	sourceId: string;
	versionId: string;
}

export interface MemoryPackPurgeReport {
	packId: string;
	versions: number;
	sources: number;
}

export interface MemoryPackVersionDto {
	id: string;
	packId: string;
	version: number;
	parentVersionId: string | null;
	status: "published" | "superseded" | "archived";
	contentHash: string;
	claimCount: number;
	evidenceCount: number;
	tokenEstimate: number;
	derivedSourceId: string | null;
	note: string | null;
	publishedAt: number;
	createdAt: number;
}

export interface MemoryPackVersionDiff {
	fromVersionId: string | null;
	toVersionId: string;
	added: string[];
	removed: string[];
	changed: string[];
	unchanged: number;
}

export function fetchMemoryPacks(
	includeDeleted = false,
): Promise<MemoryPackDto[]> {
	return trpcRequest("memoryPacks.list", {
		method: "GET",
		input: includeDeleted ? { includeDeleted: true } : {},
	});
}

export function createMemoryPack(input: {
	name: string;
	description?: string | null;
	scopes: string[];
}): Promise<MemoryPackDto> {
	return trpcRequest("memoryPacks.create", { method: "POST", input });
}

export function fetchMemoryPackVersions(
	packId: string,
): Promise<MemoryPackVersionDto[]> {
	return trpcRequest("memoryPacks.versions", {
		method: "GET",
		input: { id: packId },
	});
}

export function publishMemoryPack(
	packId: string,
	input: { note?: string | null; claimIds?: string[] } = {},
): Promise<MemoryPackVersionDto> {
	return trpcRequest("memoryPacks.publish", {
		method: "POST",
		input: { id: packId, ...input },
	});
}

export function diffMemoryPack(
	packId: string,
	input: { fromVersionId?: string; toVersionId?: string } = {},
): Promise<MemoryPackVersionDiff> {
	return trpcRequest("memoryPacks.diff", {
		method: "GET",
		input: { id: packId, ...input },
	});
}

export function republishMemoryPackVersion(
	packId: string,
	versionId: string,
	note?: string | null,
): Promise<MemoryPackVersionDto> {
	return trpcRequest("memoryPacks.republish", {
		method: "POST",
		input: { id: packId, versionId, note },
	});
}

export function archiveMemoryPack(packId: string): Promise<MemoryPackDto> {
	return trpcRequest("memoryPacks.archive", {
		method: "POST",
		input: { id: packId },
	});
}

export function enableMemoryPackFollow(
	packId: string,
): Promise<MemoryPackFollowDto> {
	return trpcRequest("memoryPacks.follow", {
		method: "POST",
		input: { id: packId },
	});
}

export function deleteMemoryPack(packId: string): Promise<MemoryPackDto> {
	return trpcRequest("memoryPacks.delete", {
		method: "POST",
		input: { id: packId },
	});
}

export function purgeMemoryPack(
	packId: string,
): Promise<MemoryPackPurgeReport> {
	return trpcRequest("memoryPacks.purge", {
		method: "POST",
		input: { id: packId },
	});
}

export function cleanupMemoryPackVersion(
	packId: string,
	versionId: string,
): Promise<MemoryPackVersionDto> {
	return trpcRequest("memoryPacks.cleanupVersion", {
		method: "POST",
		input: { id: packId, versionId },
	});
}

/* ------------------------------------------------------------------ */
/* IM channels: provider-specific configs, secrets stay in Keychain.   */
/* ------------------------------------------------------------------ */

export type ImProvider =
	| "dingtalk_dws"
	| "feishu_cli"
	| "wechat_linux"
	| "wechat_official"
	| "wechat_work"
	| "dingtalk"
	| "feishu";

export type ImChannelStatus = "active" | "paused" | "error";

export interface ImChannelDto {
	id: string;
	provider: ImProvider;
	name: string;
	config: Record<string, unknown>;
	status: ImChannelStatus;
	credentialId: string | null;
	hasSecret: boolean;
	lastTestedAt: number | null;
	lastTestOk: boolean | null;
	lastError: string | null;
	createdAt: number;
	updatedAt: number;
}

export interface ImTestResult {
	ok: boolean;
	message: string;
	testedAt: number;
}

export interface ImChannelInput {
	id?: string;
	provider: ImProvider;
	name: string;
	config: Record<string, string>;
	secrets?: Record<string, string>;
}

export function fetchImChannels(): Promise<ImChannelDto[]> {
	return trpcRequest("im.list", { method: "GET" });
}

export interface ImDetection {
	provider: ImProvider;
	label: string;
	installed: boolean;
	path: string | null;
	version: string | null;
	login: "unknown";
}

export function detectImClients(): Promise<ImDetection[]> {
	return trpcRequest("im.detect", { method: "GET" });
}

export function saveImChannel(input: ImChannelInput): Promise<ImChannelDto> {
	return trpcRequest("im.upsert", { method: "POST", input });
}

export function testImChannel(channelId: string): Promise<ImTestResult> {
	return trpcRequest("im.test", {
		method: "POST",
		input: { id: channelId },
	});
}

export function setImChannelStatus(
	channelId: string,
	status: "active" | "paused",
): Promise<ImChannelDto> {
	return trpcRequest("im.setStatus", {
		method: "POST",
		input: { id: channelId, status },
	});
}

export function removeImChannel(channelId: string): Promise<{ id: string }> {
	return trpcRequest("im.remove", {
		method: "POST",
		input: { id: channelId },
	});
}

/* ------------------------------------------------------------------ */
/* Ontology: deterministic entities, relations and scope filters.      */
/* ------------------------------------------------------------------ */

export interface OntologyStats {
	entities: number;
	relations: number;
	terms: number;
	byType: Record<string, number>;
	documentsScanned: number;
	businessEntities: number;
	businessRelations: number;
	lastBuiltAt: number;
}

export type AliasMatchType = "exact" | "close" | "broad" | "narrow";

export interface AliasMatch {
	name: string;
	matchType: AliasMatchType;
}

export interface OntologyEntity {
	id: string;
	type: string;
	name: string;
	aliases: string[];
	aliasMatches: AliasMatch[];
	attributes: Record<string, unknown>;
	scopes: string[];
	evidenceRef: string | null;
	sourceId: string | null;
	documentId: string | null;
	origin: "auto" | "manual";
	createdAt: number;
	updatedAt: number;
}

export interface OntologyTerm {
	id: string;
	kind: "entity" | "relation";
	name: string;
	label: string | null;
	description: string | null;
	scopes: string[];
	updatedAt: number;
}

export async function fetchOntologyTerms(): Promise<OntologyTerm[]> {
	const rows = await trpcRequest<
		Array<{
			id: string;
			kind: "entity" | "relation";
			name: string;
			label: string | null;
			description: string | null;
			scopesJson: string;
			updatedAt: number;
		}>
	>("ontology.terms", { method: "GET" });
	return rows.map((row) => {
		let scopes: string[] = [];
		try {
			const parsed: unknown = JSON.parse(row.scopesJson);
			if (Array.isArray(parsed))
				scopes = parsed.filter((item) => typeof item === "string");
		} catch {
			scopes = [];
		}
		return { ...row, scopes };
	});
}

export function fetchOntologyStats(): Promise<OntologyStats> {
	return trpcRequest("ontology.stats", { method: "GET" });
}

export function rebuildOntology(): Promise<
	OntologyStats & { errors: string[] }
> {
	return trpcRequest("ontology.rebuild", { method: "POST" });
}

export function searchOntology(input: {
	query?: string;
	type?: string;
	limit?: number;
	scopes?: string[];
}): Promise<OntologyEntity[]> {
	return trpcRequest("ontology.search", { method: "GET", input });
}

export function fetchOntologyExport(): Promise<{
	version: string;
	generatedAt: number;
	jsonld: Record<string, unknown>;
	shacl: Record<string, unknown>;
}> {
	return trpcRequest("ontology.export", { method: "GET" });
}

export interface BusinessAttribute {
	name: string;
	label: string;
	required?: boolean;
}

export interface BusinessEntityType {
	type: string;
	label: string;
	description: string;
	domain: string;
	attributes: BusinessAttribute[];
}

export interface BusinessRelationType {
	type: string;
	label: string;
	description: string;
	domain: string;
	from: string[];
	to: string[];
}

export interface BusinessDomain {
	id: string;
	label: string;
	description: string;
}

export interface BusinessModel {
	domains: BusinessDomain[];
	entityTypes: BusinessEntityType[];
	relationTypes: BusinessRelationType[];
}

export interface OntologyRelation {
	id: string;
	type: string;
	fromEntityId: string;
	toEntityId: string;
	attributes: Record<string, unknown>;
	evidenceRef: string | null;
	origin: "auto" | "manual";
}

export function fetchBusinessModel(): Promise<BusinessModel> {
	return trpcRequest("ontology.business.model", { method: "GET" });
}

export function fetchBusinessGraph(): Promise<{
	entities: OntologyEntity[];
	relations: OntologyRelation[];
}> {
	return trpcRequest("ontology.business.list", { method: "GET" });
}

export function createBusinessEntity(input: {
	type: string;
	name: string;
	aliases?: string[];
	aliasMatches?: AliasMatch[];
	attributes?: Record<string, unknown>;
	scopes?: string[];
}): Promise<OntologyEntity> {
	return trpcRequest("ontology.business.createEntity", {
		method: "POST",
		input,
	});
}

export function deleteBusinessEntity(id: string): Promise<{ ok: boolean }> {
	return trpcRequest("ontology.business.deleteEntity", {
		method: "POST",
		input: { id },
	});
}

export function createBusinessRelation(input: {
	type: string;
	from: string;
	to: string;
	attributes?: Record<string, unknown>;
}): Promise<OntologyRelation> {
	return trpcRequest("ontology.business.createRelation", {
		method: "POST",
		input,
	});
}

export function deleteBusinessRelation(id: string): Promise<{ ok: boolean }> {
	return trpcRequest("ontology.business.deleteRelation", {
		method: "POST",
		input: { id },
	});
}

/* ------------------------------------------------------------------ */
/* Digital twins: named personas over a context pack.                  */
/* ------------------------------------------------------------------ */

export interface TwinDto {
	id: string;
	name: string;
	persona: string | null;
	packId: string | null;
	scopes: string[];
	grantIds: string[];
	status: "active" | "paused";
	createdAt: number;
	updatedAt: number;
}

export interface ResolvedTwin {
	twinId: string;
	name: string;
	persona: string | null;
	packId: string;
	scopes: string[];
	grantIds: string[];
	capabilities: Array<{
		id: string;
		type: CapabilityType;
		mode: GrantMode;
		scopes: string[];
		tools: string[];
	}>;
	estimatedTokens: number;
	tokenBudget: number;
}

export function fetchTwins(): Promise<TwinDto[]> {
	return trpcRequest("twins.list", { method: "GET" });
}

export function resolveTwin(
	id: string,
	agentId: string,
): Promise<ResolvedTwin> {
	return trpcRequest("twins.resolve", {
		method: "GET",
		input: { id, agentId },
	});
}

export function createTwin(input: {
	name: string;
	persona?: string;
	packId: string;
	scopes?: string[];
	grantIds?: string[];
}): Promise<TwinDto> {
	return trpcRequest("twins.create", { method: "POST", input });
}

export function pauseTwin(id: string): Promise<TwinDto> {
	return trpcRequest("twins.pause", { method: "POST", input: { id } });
}

export function resumeTwin(id: string): Promise<TwinDto> {
	return trpcRequest("twins.resume", { method: "POST", input: { id } });
}
