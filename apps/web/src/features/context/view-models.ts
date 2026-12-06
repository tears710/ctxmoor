import type {
	AgentClient,
	AgentGrant,
	CredentialBinding,
	GrantMode,
	PackStatus,
	RiskLevel,
} from "@ctxmoor/core";
import type {
	CapabilityKind,
	CapabilityRegistryItem,
} from "@ctxmoor/ui/components/capability-registry";
import type { BrokerCredential } from "@ctxmoor/ui/components/credential-broker";
import type {
	GrantMatrixAgent,
	GrantMatrixCapability,
	GrantMatrixCell,
} from "@ctxmoor/ui/components/grant-matrix";
import type { StatusTone } from "@ctxmoor/ui/components/status-pill";
import type { ContextSnapshot, GrantDiffRowView } from "./mock-data";

export const MODE_META: Record<GrantMode, { label: string; tone: StatusTone }> =
	{
		allow: { label: "允许", tone: "healthy" },
		readonly: { label: "只读", tone: "syncing" },
		draft: { label: "草稿", tone: "attention" },
		deny: { label: "未授权", tone: "neutral" },
	};

export const PACK_STATUS_TONE: Record<PackStatus, StatusTone> = {
	draft: "neutral",
	preview: "syncing",
	active: "healthy",
	expired: "attention",
	revoked: "risk",
};

export const RISK_META: Record<RiskLevel, { label: string; tone: StatusTone }> =
	{
		g1: { label: "G1 · 内部", tone: "neutral" },
		g2: { label: "G2 · 系统写", tone: "attention" },
		g3: { label: "G3 · 外发", tone: "risk" },
	};

export const DIFF_RISK_META: Record<
	GrantDiffRowView["risk"],
	{ label: string; tone: StatusTone }
> = {
	low: { label: "低", tone: "healthy" },
	medium: { label: "中", tone: "attention" },
	high: { label: "高", tone: "risk" },
};

export const AUDIT_RESULT_META: Record<
	string,
	{ label: string; tone: StatusTone }
> = {
	ok: { label: "放行", tone: "healthy" },
	denied: { label: "拒绝", tone: "risk" },
	pending: { label: "待审批", tone: "attention" },
	approved: { label: "已批准", tone: "violet" },
};

const ACTOR_META: Record<string, { label: string; tone: StatusTone }> = {
	owner: { label: "Owner", tone: "violet" },
	system: { label: "System", tone: "neutral" },
};

const PROVIDER_LABEL: Record<string, string> = {
	dingtalk: "钉钉 OA",
	crm: "CRM API",
	smtp: "SMTP 发信",
};

function matrixCapabilities(
	snapshot: ContextSnapshot,
): GrantMatrixCapability[] {
	return [
		...snapshot.skills.map((skill) => ({
			id: skill.id,
			name: skill.name,
			kindLabel: "Skill",
		})),
		...snapshot.mcpServers.map((server) => ({
			id: server.id,
			name: server.name,
			kindLabel: "MCP",
		})),
		...snapshot.credentials.map((credential) => ({
			id: credential.id,
			name: PROVIDER_LABEL[credential.provider] ?? credential.provider,
			kindLabel: "凭据",
		})),
	];
}

/** Default capability row: prefer a skill over MCP over credential. */
export function defaultCapabilityId(snapshot: ContextSnapshot): string {
	return (
		snapshot.skills[0]?.id ??
		snapshot.mcpServers[0]?.id ??
		snapshot.credentials[0]?.id ??
		""
	);
}

/** Pack shown alongside the capability matrix: active first, else the first pack. */
export function primaryPackId(snapshot: ContextSnapshot): string {
	const active = snapshot.packs.find((pack) => pack.status === "active");
	return active?.id ?? snapshot.packs[0]?.id ?? "";
}

export function agentInitial(name: string): string {
	return name.trim().charAt(0).toUpperCase();
}

export function agentById(
	snapshot: ContextSnapshot,
	id: string,
): AgentClient | undefined {
	return snapshot.agents.find((agent) => agent.id === id);
}

export function actorLabel(
	snapshot: ContextSnapshot,
	actor: string,
): { label: string; tone: StatusTone } {
	const agent = snapshot.agents.find(
		(candidate) =>
			candidate.id === actor ||
			candidate.kind === actor ||
			candidate.name.toLowerCase().replaceAll(" ", "_") === actor,
	);
	if (agent) {
		return {
			label: agent.name,
			tone: agent.status === "active" ? "healthy" : "neutral",
		};
	}
	return ACTOR_META[actor] ?? { label: actor, tone: "neutral" };
}

function grantsFor(
	snapshot: ContextSnapshot,
	capabilityId: string,
): AgentGrant[] {
	return snapshot.grants.filter(
		(grant) => grant.capabilityId === capabilityId && grant.mode !== "deny",
	);
}

function usingAgents(
	snapshot: ContextSnapshot,
	capabilityId: string,
): string[] {
	const ids = new Set(
		grantsFor(snapshot, capabilityId).map((grant) => grant.agentId),
	);
	return [...ids].map((id) => {
		const agent = agentById(snapshot, id);
		return agent ? agentInitial(agent.name) : "?";
	});
}

function scopeLabelOf(snapshot: ContextSnapshot, capabilityId: string): string {
	const scopes = [
		...new Set(
			grantsFor(snapshot, capabilityId).flatMap((grant) => grant.scopes),
		),
	];
	return scopes.length > 0 ? scopes.join(" · ") : "未授予";
}

function commandLine(command: Record<string, unknown> | null): string {
	if (!command) return "";
	const name = typeof command.command === "string" ? command.command : "";
	const args = Array.isArray(command.args)
		? command.args.filter((arg): arg is string => typeof arg === "string")
		: [];
	return [name, ...args].filter(Boolean).join(" ");
}

export function buildRegistryItems(
	snapshot: ContextSnapshot,
): CapabilityRegistryItem[] {
	const items: CapabilityRegistryItem[] = [];

	for (const skill of snapshot.skills) {
		const meta = snapshot.capabilityMeta[skill.id];
		const untested = skill.evalStatus !== "passed";
		const paused = skill.status !== "active";
		items.push({
			id: skill.id,
			kind: "skill" satisfies CapabilityKind,
			name: skill.name,
			subtitle: `${skill.sourcePath} · ${meta?.lastUsed ?? "未调用"}`,
			version: `v${skill.version}`,
			agents: usingAgents(snapshot, skill.id),
			scopeLabel: scopeLabelOf(snapshot, skill.id),
			statusTone: untested ? "attention" : paused ? "neutral" : "healthy",
			statusLabel: untested ? "待评估" : paused ? "已暂停" : "已通过",
		});
	}

	for (const server of snapshot.mcpServers) {
		const unhealthy = server.health === "unhealthy";
		items.push({
			id: server.id,
			kind: "mcp" satisfies CapabilityKind,
			name: server.name,
			subtitle: server.endpoint ?? commandLine(server.command),
			version: server.transport.toUpperCase(),
			agents: usingAgents(snapshot, server.id),
			scopeLabel: `${server.tools.length} tools`,
			statusTone: unhealthy ? "risk" : "healthy",
			statusLabel: unhealthy ? "桥接不可用" : "在线",
		});
	}

	for (const credential of snapshot.credentials) {
		const expiring = isRotationDue(credential);
		const revoked = credential.status === "revoked";
		items.push({
			id: credential.id,
			kind: "credential" satisfies CapabilityKind,
			name: PROVIDER_LABEL[credential.provider] ?? credential.provider,
			subtitle: `钥匙串 · ${credential.keychainService}`,
			version: "Keychain",
			agents: usingAgents(snapshot, credential.id),
			scopeLabel: credential.scopes.join(" · "),
			statusTone: revoked ? "neutral" : expiring ? "attention" : "healthy",
			statusLabel: revoked ? "已撤销" : expiring ? "即将轮换" : "使用中",
		});
	}

	return items;
}

function isRotationDue(credential: CredentialBinding): boolean {
	return (
		credential.rotationDueAt != null &&
		credential.rotationDueAt <= Date.now() + 24 * 60 * 60 * 1000
	);
}

export function buildMatrix(snapshot: ContextSnapshot): {
	agents: GrantMatrixAgent[];
	capabilities: GrantMatrixCapability[];
	cells: GrantMatrixCell[];
} {
	const agents: GrantMatrixAgent[] = snapshot.agents.map((agent) => ({
		id: agent.id,
		name: agent.name,
		initial: agentInitial(agent.name),
	}));

	const capabilities = matrixCapabilities(snapshot);

	const cells: GrantMatrixCell[] = [];
	for (const agent of snapshot.agents) {
		for (const capability of capabilities) {
			const grant = snapshot.grants.find(
				(candidate) =>
					candidate.agentId === agent.id &&
					candidate.capabilityId === capability.id,
			);
			cells.push({
				agentId: agent.id,
				capabilityId: capability.id,
				mode: grant?.mode ?? "deny",
				scopes: grant?.scopes ?? [],
			});
		}
	}

	return { agents, capabilities, cells };
}

export function buildBrokerCredentials(
	snapshot: ContextSnapshot,
): BrokerCredential[] {
	return snapshot.credentials.map((credential) => ({
		id: credential.id,
		name: PROVIDER_LABEL[credential.provider] ?? credential.provider,
		handle: `${credential.handlePrefix}${credential.id.slice(-8).toLowerCase()}`,
		scopes: credential.scopes,
		ttlSeconds: credential.ttlSeconds,
		status:
			credential.status === "revoked"
				? "revoked"
				: isRotationDue(credential)
					? "expiring"
					: "active",
		provider: credential.provider,
		requiresApproval: credential.scopes.includes("mail:send"),
	}));
}
