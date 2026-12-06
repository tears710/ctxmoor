import type { DaemonDatabase } from "../db/client";
import { AuditWriter } from "./audit";
import { LeaseIssuer } from "./lease-issuer";
import { PackCompiler } from "./pack-compiler";
import { TwinService } from "./twin-service";

export interface ServiceOptions {
	now?: () => number;
}

/** Builds the pack / lease / audit / twin services against one database handle. */
export function createServices(
	db: DaemonDatabase,
	options: ServiceOptions = {},
) {
	const audit = new AuditWriter(db, options);
	const compiler = new PackCompiler(db, options);
	const leases = new LeaseIssuer(db, { ...options, compiler, audit });
	const twins = new TwinService({ db, compiler, now: options.now });
	return { audit, compiler, leases, twins };
}

export type Services = ReturnType<typeof createServices>;

export type {
	ActionFacts,
	ActionRequestDto,
	ActionRequestInput,
} from "./action-service";
export {
	classifyRequest,
	createActionRequest,
	getActionRequest,
} from "./action-service";
export type {
	AgentDto,
	AgentSnippet,
	RegisterAgentInput,
} from "./agent-service";
export {
	AGENT_KEY_PREFIX,
	buildConnectSnippet,
	findAgentByAuthorization,
	generateAgentKey,
	getAgent,
	hashAgentKey,
	issueAgentKey,
	listAgents,
	registerAgent,
	setAgentStatus,
	touchAgent,
} from "./agent-service";
export type {
	AuditEventDto,
	AuditQueryFilter,
	AuditRecordInput,
	AuditRecordResult,
	ReplayEvent,
} from "./audit";
export { AuditWriter } from "./audit";
export type { ContextErrorCode } from "./errors";
export { ContextError, isContextError } from "./errors";
export type {
	IssuedLease,
	LeaseDto,
	LeaseIssueInput,
	LeaseListFilter,
	LeaseUsableInput,
	LeaseUsableResult,
} from "./lease-issuer";
export { LeaseIssuer, toLeaseDto } from "./lease-issuer";
export type { OnboardReport } from "./onboarding-service";
export { onboardScanResult } from "./onboarding-service";
export type {
	EntityDetail,
	EntityDto,
	EntityQuery,
	OntologyStats,
	RebuildReport,
	RelationDto,
} from "./ontology-service";
export { OntologyService } from "./ontology-service";
export type {
	CapabilityEffective,
	CreatePackInput,
	EffectiveSummary,
	PackDto,
	PackPolicy,
	PackPreview,
	ToolEffective,
} from "./pack-compiler";
export {
	PACK_DEFAULT_TOKEN_BUDGET,
	PACK_DEFAULT_TTL_SECONDS,
	PackCompiler,
	toPackDto,
} from "./pack-compiler";
export type {
	CookieHttpConfig,
	LocalFileConfig,
	SourceDocumentDto,
	SourceDto,
	SyncReport,
} from "./source-service";
export {
	assertFetchableUrl,
	MAX_DOCUMENT_CHARS,
	parseCookiePayload,
	SourceService,
} from "./source-service";
export type {
	CreateTwinInput,
	ResolvedTwin,
	TwinDto,
} from "./twin-service";
export { TwinService, toTwinDto } from "./twin-service";
