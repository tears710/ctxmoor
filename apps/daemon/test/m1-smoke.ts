import { createServer } from "node:net";
import type { ContextPack, RuntimeLease, Scope } from "@ctxmoor/core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { ActionDTO } from "../src/services/actions";
import type { AgentDTO } from "../src/services/agents";
import type { GrantDTO } from "../src/services/grants";
import type { CapabilityRecord } from "../src/services/registry";
import type { ScanResult } from "../src/services/scan";
import { startBrowserFixture } from "./browser-fixture";

type Check = { name: string; passed: boolean };
export type SmokeSummary = {
	steps: Check[];
	passed: number;
	failed: number;
	checks: Check[];
};
type OwnerStatus = {
	bound: boolean;
	isOwner: boolean;
	requiresConfirmation: boolean;
};
type Preview = {
	pack: ContextPack;
	allowed: boolean;
	effectiveScopes: Scope[];
	previewFingerprint: string;
};
type PackResult = {
	pack: { id: string; grantIds?: string[] };
	scopes: Scope[];
	capabilities: { id: string }[];
	lease?: Pick<
		RuntimeLease,
		"id" | "agentId" | "packId" | "scopes" | "expiresAt" | "status"
	>;
	leaseToken?: string;
	traceId: string;
};
type ActionResult = { action: { id: string; status: string }; traceId: string };
type Event = {
	id: string;
	traceId: string;
	actor: string;
	kind: string | null;
	result: string;
	requestId: string | null;
	policy: Record<string, unknown>;
	source?: "audit" | "evidence";
};
class SmokeFailure extends Error {}
const ORIGIN = "http://127.0.0.1:4345";
const TOOLS = [
	"capability.search",
	"capability.request",
	"context.pack",
	"action.request",
	"action.status",
];
// Historical resource-data windows deliberately differ from authorization expiry.
const documentScope = (id: string): Scope[] => [
	{
		resourceType: "document",
		resourceIds: [id],
		actions: ["read"],
		from: 10,
		to: 20,
	},
];
const platformScopes: Scope[] = [
	{ resourceType: "context", resourceIds: ["*"], actions: ["read", "request"] },
];
const same = (left: unknown, right: unknown) =>
	JSON.stringify(left) === JSON.stringify(right);

export async function runM1Smoke(): Promise<SmokeSummary> {
	const steps: Check[] = [];
	const checks: Check[] = [];
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), 90_000);
	const abort = () => controller.abort();
	process.once("SIGINT", abort);
	process.once("SIGTERM", abort);
	let fixture: Awaited<ReturnType<typeof startBrowserFixture>> | undefined;
	const clients: {
		client: Client;
		transport: StreamableHTTPClientTransport;
	}[] = [];
	const sensitive: string[] = [];
	let currentStep = "fixture_start";
	const check = (condition: unknown, name: string): void => {
		checks.push({ name, passed: Boolean(condition) });
		if (!condition) throw new SmokeFailure(name);
	};
	const step = async (name: string, operation: () => Promise<void>) => {
		currentStep = name;
		await operation();
		steps.push({ name, passed: true });
	};
	// Avoid Bun's possible port-sharing behavior; never kill another listener.
	const preflight = (port: number) =>
		new Promise<void>((resolve, reject) => {
			const listener = createServer();
			listener.once("error", () =>
				reject(new SmokeFailure(`port_${port}_busy_or_unavailable`)),
			);
			listener.listen({ host: "127.0.0.1", port, exclusive: true }, () =>
				listener.close((error) =>
					error
						? reject(new SmokeFailure(`port_${port}_preflight_close`))
						: resolve(),
				),
			);
		});
	let cookie = "";
	let otherCookie = "";
	let ownerUserId = "";
	let a!: AgentDTO;
	let b!: AgentDTO;
	let skill!: CapabilityRecord;
	let secondSkill!: CapabilityRecord;
	let platform!: CapabilityRecord;
	let target!: GrantDTO;
	let platformGrant!: GrantDTO;
	let approvedGrant!: GrantDTO;
	let pack!: ContextPack;
	let keyA = "";
	let keyB = "";
	let clientA!: Client;
	let clientB!: Client;
	let firstRead!: PackResult;
	let secondRead!: PackResult;
	let livePersonalPack = "";
	let deniedTrace = "";
	let approved!: ActionDTO;
	let requested!: ActionResult;
	const expiry = () => Date.now() + 600_000;
	const remember = (value: string) => {
		sensitive.push(value);
		return value;
	};
	const leakFree = (value: unknown, name: string) => {
		const text = typeof value === "string" ? value : JSON.stringify(value);
		check(
			!sensitive.some((secret) => secret.length > 0 && text.includes(secret)),
			name,
		);
	};
	const request = async (
		url: string,
		method = "GET",
		body?: unknown,
		authCookie = cookie,
		headers: Record<string, string> = {},
	) => {
		const parsed = new URL(url);
		check(
			parsed.hostname === "127.0.0.1" &&
				["4343", "4344"].includes(parsed.port) &&
				parsed.protocol === "http:",
			"http_loopback_only",
		);
		return fetch(url, {
			method,
			redirect: "error",
			signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]),
			headers: {
				origin: ORIGIN,
				...(authCookie ? { cookie: authCookie } : {}),
				...(body === undefined ? {} : { "content-type": "application/json" }),
				...headers,
			},
			...(body === undefined ? {} : { body: JSON.stringify(body) }),
		});
	};
	const rpcResponse = (
		name: string,
		input?: unknown,
		mutate = false,
		authCookie = cookie,
		headers: Record<string, string> = {},
	) => {
		const query =
			!mutate && input !== undefined
				? `?input=${encodeURIComponent(JSON.stringify(input))}`
				: "";
		return request(
			`${fixture!.daemonURL}/trpc/${name}${query}`,
			mutate ? "POST" : "GET",
			mutate ? (input ?? {}) : undefined,
			authCookie,
			headers,
		);
	};
	const rpc = async <T>(
		name: string,
		input?: unknown,
		mutate = false,
	): Promise<T> => {
		const response = await rpcResponse(name, input, mutate);
		const result = (await response.json()) as { result?: { data: T } };
		check(response.ok && result.result !== undefined, `http_${name}_succeeded`);
		return result.result!.data;
	};
	const denyHTTP = async (
		name: string,
		input: unknown,
		mutate: boolean,
		status: number,
		authCookie = cookie,
		headers: Record<string, string> = {},
	) => {
		const response = await rpcResponse(
			name,
			input,
			mutate,
			authCookie,
			headers,
		);
		check(response.status === status, `http_${name}_denied_${status}`);
		leakFree(await response.text(), `http_${name}_error_redacted`);
	};
	const sessionCookie = (response: Response) => {
		const value = response.headers
			.getSetCookie()
			.find((entry) => entry.startsWith("better-auth.session_token="));
		check(value && /httponly/i.test(value), "auth_signed_http_only_cookie");
		const pair = value!.split(";")[0]!;
		check(
			decodeURIComponent(pair.slice(pair.indexOf("=") + 1)).includes("."),
			"auth_cookie_signature_present",
		);
		remember(pair);
		remember(decodeURIComponent(pair.slice(pair.indexOf("=") + 1)));
		return pair;
	};
	const identity = (suffix: string) => ({
		name: `Synthetic M1 ${suffix}`,
		email: `m1-${suffix}@example.test`,
		password: remember(`Synthetic-M1-${suffix}-only-4343!`),
	});
	const sdk = async (secret: string) => {
		const client = new Client({ name: "synthetic-m1-smoke", version: "1" });
		const transport = new StreamableHTTPClientTransport(
			new URL(`${fixture!.daemonURL}/mcp`),
			{
				requestInit: { headers: { Authorization: `Bearer ${secret}` } },
				// Real fetch, not an in-process gateway mock; block any SDK redirect/off-host request.
				fetch: (input, init) => {
					const url = new URL(
						input instanceof Request ? input.url : input.toString(),
					);
					if (url.origin !== fixture!.daemonURL || url.pathname !== "/mcp")
						throw new SmokeFailure("sdk_loopback_only");
					return fetch(input, {
						...init,
						redirect: "error",
						signal: AbortSignal.any([
							controller.signal,
							AbortSignal.timeout(5000),
							...(init?.signal ? [init.signal] : []),
						]),
					});
				},
			},
		);
		client.onerror = () => {};
		transport.onerror = () => {};
		clients.push({ client, transport });
		await client.connect(transport);
		return client;
	};
	const tool = async <T>(
		client: Client,
		name: string,
		args: Record<string, unknown> = {},
		deniedCode?: string,
	): Promise<T> => {
		const result = await client.callTool({ name, arguments: args }, undefined, {
			timeout: 5000,
		});
		const content = result.content as { type: string; text?: string }[];
		check(
			content.length === 1 && content[0]?.type === "text",
			`sdk_${name}_json_result`,
		);
		const data = JSON.parse(content[0]!.text!) as T & { code?: string };
		leakFree(result, `sdk_${name}_no_input_secrets`);
		check(
			deniedCode
				? result.isError === true && data.code === deniedCode
				: result.isError !== true,
			`sdk_${name}_${deniedCode ?? "succeeded"}`,
		);
		return data;
	};
	const deniedSDK = async (
		client: Client,
		name = "capability.search",
		args: Record<string, unknown> = {},
	) => {
		let refused = false;
		try {
			await client.callTool({ name, arguments: args }, undefined, {
				timeout: 5000,
			});
		} catch (error) {
			leakFree(String(error), "sdk_transport_error_no_original_credentials");
			refused = (error as { code?: unknown }).code === 401;
		}
		check(refused, "sdk_old_credential_http_401");
	};
	const dynamicPack = (id: string) => ({
		task: `Synthetic M1 ${id}`,
		persona: "Assistant",
		scopes: documentScope(id),
		capabilityRefs: [
			{ type: "skill", id: secondSkill.id, version: secondSkill.version },
		],
		ttlSeconds: 600,
	});
	const actionInput = (
		id: string,
		idempotencyKey: string,
		expiresAt = expiry(),
	) => ({
		capabilityType: "skill",
		capabilityId: secondSkill.id,
		mode: "readonly",
		scopes: documentScope(id),
		expiresAt,
		reason: "Synthetic read scope",
		idempotencyKey,
	});
	const leases = () => rpc<RuntimeLease[]>("leases.list", {});
	const leaseRevoked = async (id: string) =>
		check(
			(await leases()).find((lease) => lease.id === id)?.status === "revoked",
			"http_old_lease_revoked_state",
		);
	try {
		await step("01_anonymous_and_origin", async () => {
			await preflight(4343);
			await preflight(4344);
			fixture = await startBrowserFixture(controller.signal);
			check(
				fixture.authURL === "http://127.0.0.1:4343" &&
					fixture.daemonURL === "http://127.0.0.1:4344",
				"real_fixture_fixed_local_ports",
			);
			await denyHTTP("owner.status", undefined, false, 401, "");
			await denyHTTP(
				"agents.register",
				{ kind: "qoder", name: "Unauthorized" },
				true,
				401,
				"",
			);
			for (const authorization of [
				"Bearer ctx_agent_" + "0".repeat(64),
				"Bearer synthetic-owner-token",
			]) {
				await denyHTTP(
					"owner.bind",
					{ code: "synthetic-local-confirmation" },
					true,
					401,
					"",
					{ authorization },
				);
			}
			await denyHTTP(
				"owner.bind",
				{ code: "synthetic-local-confirmation" },
				true,
				403,
				"",
				{ origin: "http://127.0.0.1:4999" },
			);
		});
		await step("02_real_auth_signup_login", async () => {
			const account = identity("owner");
			const signup = await request(
				`${fixture!.authURL}/api/auth/sign-up/email`,
				"POST",
				account,
				"",
			);
			check(signup.ok, "real_auth_signup");
			cookie = sessionCookie(signup);
			await signup.arrayBuffer();
			const signout = await request(
				`${fixture!.authURL}/api/auth/sign-out`,
				"POST",
				{},
			);
			check(signout.ok, "real_auth_signup_session_signout");
			await signout.arrayBuffer();
			const login = await request(
				`${fixture!.authURL}/api/auth/sign-in/email`,
				"POST",
				{ email: account.email, password: account.password },
				"",
			);
			check(login.ok, "real_auth_password_login");
			cookie = sessionCookie(login);
			await login.arrayBuffer();
			const response = await request(
				`${fixture!.authURL}/api/auth/get-session?disableCookieCache=true`,
			);
			const session = (await response.json()) as {
				user?: { id: string; email: string };
				session?: { userId: string };
			};
			check(
				response.ok &&
					session.user?.email === account.email &&
					session.user.id === session.session?.userId,
				"real_auth_user_session_binding",
			);
			ownerUserId = session.user!.id;
			await denyHTTP(
				"owner.status",
				undefined,
				false,
				401,
				"better-auth.session_token=synthetic-forged.invalid-signature",
			);
			await denyHTTP("scan.start", {}, true, 403); // Authenticated is not Owner before bind.
		});
		await step("03_confirm_owner_singleton", async () => {
			const before = await rpc<OwnerStatus>("owner.status");
			check(
				!before.bound && !before.isOwner && before.requiresConfirmation,
				"fresh_owner_unbound",
			);
			await denyHTTP(
				"owner.bind",
				{ code: "synthetic-wrong-confirmation" },
				true,
				403,
			);
			const bound = await rpc<OwnerStatus>(
				"owner.bind",
				{ code: "synthetic-local-confirmation" },
				true,
			);
			check(
				bound.bound && bound.isOwner && !bound.requiresConfirmation,
				"owner_bound_by_real_session_confirmation",
			);
			check(
				(await rpc<OwnerStatus>("owner.status")).isOwner,
				"owner_binding_persisted",
			);
			for (const name of [
				"grants.list",
				"packs.list",
				"agents.list",
				"credentials.list",
				"leases.list",
			]) {
				check(
					(await rpc<unknown[]>(name)).length === 0,
					`fresh_no_seed_${name}`,
				);
			}
			const account = identity("nonowner");
			const signup = await request(
				`${fixture!.authURL}/api/auth/sign-up/email`,
				"POST",
				account,
				"",
			);
			check(signup.ok, "real_second_user_signup");
			otherCookie = sessionCookie(signup);
			await signup.arrayBuffer();
			await denyHTTP(
				"owner.bind",
				{ code: "synthetic-local-confirmation" },
				true,
				403,
				otherCookie,
			);
			await denyHTTP("grants.list", undefined, false, 403, otherCookie);
			await denyHTTP("scan.start", {}, true, 403, cookie, {
				origin: "http://127.0.0.1:4999",
			});
		});
		await step("04_real_scanner_and_two_agents", async () => {
			const scan = await rpc<ScanResult>("scan.start", {}, true);
			check(
				scan.run.status === "completed" &&
					scan.run.agentsFound === 3 &&
					scan.run.mcpFound === 3 &&
					scan.run.skillsFound === 3,
				"scanner_three_synthetic_clients",
			);
			check(
				!JSON.stringify(scan).includes(
					"synthetic-scanner-secret-never-persist",
				),
				"scanner_secret_not_retained",
			);
			check(
				(await rpc<ScanResult>("scan.latest")).run.id === scan.run.id,
				"scan_record_persisted",
			);
			const candidates = scan.candidates.filter(
				(candidate) => candidate.kind === "agent",
			);
			check(
				candidates.length === 3 &&
					scan.candidates
						.filter((candidate) => candidate.kind === "skill")
						.every((candidate) => candidate.metadata.contentRead === false),
				"scanner_metadata_only",
			);
			const register = (index: number, suffix: string) =>
				rpc<AgentDTO>(
					"agents.register",
					{
						kind: candidates[index]!.agentKind,
						name: `${candidates[index]!.name} M1 ${suffix}`,
						version: candidates[index]!.version,
						configPath: candidates[index]!.sourcePath,
					},
					true,
				);
			a = await register(0, "A");
			b = await register(1, "B");
			check(
				a.id !== b.id &&
					!a.hasKey &&
					!b.hasKey &&
					(await rpc<AgentDTO[]>("agents.list")).length === 2,
				"two_agents_no_keys_or_permissions_seeded",
			);
		});
		await step(
			"05_register_and_deterministically_evaluate_skills",
			async () => {
				const input = (name: string, scopes: Scope[]) => ({
					name,
					version: "1.0.0",
					sourcePath: `/synthetic-browser-fixture/m1/${name}`,
					compatibleAgents: [a.kind, b.kind],
					manifest: {
						scopes,
						dependencies: { toolRequired: false, credentialRequired: false },
					},
				});
				skill = await rpc<CapabilityRecord>(
					"capabilities.registerSkill",
					input("m1-doc-a", documentScope("doc-a")),
					true,
				);
				check(
					skill.evalStatus === "untested",
					"registered_skill_not_prepassed",
				);
				await denyHTTP(
					"grants.upsert",
					{
						agentId: a.id,
						capabilityType: "skill",
						capabilityId: skill.id,
						mode: "readonly",
						scopes: documentScope("doc-a"),
						expiresAt: expiry(),
					},
					true,
					400,
				);
				await denyHTTP(
					"capabilities.evaluate",
					{ type: "skill", id: skill.id, passed: true },
					true,
					400,
				);
				skill = await rpc<CapabilityRecord>(
					"capabilities.evaluate",
					{ type: "skill", id: skill.id },
					true,
				);
				check(
					skill.evalStatus === "passed" &&
						skill.evalReport?.passed === true &&
						Array.isArray(skill.evalReport.checks) &&
						skill.evalReport.checks.length > 10,
					"real_deterministic_permission_report",
				);
				const repeated = await rpc<CapabilityRecord>(
					"capabilities.evaluate",
					{ type: "skill", id: skill.id },
					true,
				);
				check(
					same(repeated.evalReport?.checks, skill.evalReport?.checks) &&
						repeated.evalReport?.contentHash === skill.evalReport?.contentHash,
					"evaluation_repeat_deterministic_content",
				);
				const scopes: Scope[] = [
					{
						...documentScope("doc-b")[0]!,
						resourceIds: ["doc-b", "doc-c", "doc-d"],
					},
				];
				secondSkill = await rpc<CapabilityRecord>(
					"capabilities.registerSkill",
					input("m1-requested-docs", scopes),
					true,
				);
				secondSkill = await rpc<CapabilityRecord>(
					"capabilities.evaluate",
					{ type: "skill", id: secondSkill.id },
					true,
				);
				check(
					secondSkill.evalStatus === "passed" &&
						secondSkill.evalReport?.passed === true,
					"second_skill_registered_evaluated_before_request",
				);
			},
		);
		await step("06_owner_target_and_explicit_platform_grants", async () => {
			target = await rpc<GrantDTO>(
				"grants.upsert",
				{
					agentId: a.id,
					capabilityType: "skill",
					capabilityId: skill.id,
					mode: "readonly",
					scopes: documentScope("doc-a"),
					expiresAt: expiry(),
				},
				true,
			);
			check(
				target.status === "active" &&
					target.mode === "readonly" &&
					same(target.scopes, documentScope("doc-a")) &&
					target.expiresAt > Date.now(),
				"target_doc_a_future_expiry_structured_scope",
			);
			const platforms = (
				await rpc<CapabilityRecord[]>("capabilities.list", { type: "mcp" })
			).filter((record) => record.name === "ctxmoor-platform");
			check(
				platforms.length === 1 &&
					platforms[0]!.evalStatus === "passed" &&
					same(
						platforms[0]!.tools.map((tool) => tool.name),
						TOOLS,
					),
				"bind_registered_single_evaluated_platform",
			);
			platform = platforms[0]!;
			const expiresAt = expiry();
			platformGrant = await rpc<GrantDTO>(
				"grants.upsert",
				{
					agentId: a.id,
					capabilityType: "mcp",
					capabilityId: platform.id,
					mode: "draft",
					scopes: platformScopes,
					expiresAt,
					toolGrants: TOOLS.map((toolName) => ({
						serverId: platform.id,
						toolName,
						mode: "draft",
						scopes: platformScopes,
						expiresAt,
					})),
				},
				true,
			);
			check(
				platformGrant.mode === "draft" &&
					platformGrant.toolGrants.length === 5 &&
					platformGrant.toolGrants.every(
						(tool) =>
							tool.serverId === platform.id &&
							tool.grantId === platformGrant.id &&
							tool.mode === "draft",
					),
				"owner_explicit_five_root_tool_grants",
			);
			check(
				(await rpc<GrantDTO[]>("grants.list", { agentId: b.id })).length === 0,
				"agent_b_no_platform_or_target_grant",
			);
		});
		await step("07_selected_pack_preview_hash_activation", async () => {
			const selectedRef = {
				type: "skill",
				id: skill.id,
				version: skill.version,
			};
			const targetGrantIds = [target.id];
			pack = await rpc<ContextPack>(
				"packs.create",
				{
					task: "Synthetic M1 document read",
					persona: "Assistant",
					scopes: documentScope("doc-a"),
					capabilityRefs: [selectedRef],
					grantIds: targetGrantIds,
					allowedActions: ["read"],
					ttlSeconds: 600,
				},
				true,
			);
			check(
				pack.status === "draft" &&
					same(pack.capabilityRefs, [selectedRef]) &&
					same(pack.grantIds, targetGrantIds),
				"pack_explicit_selected_ref_and_target_grants",
			);
			const preview = await rpc<Preview>(
				"packs.preview",
				{ id: pack.id },
				true,
			);
			check(
				preview.allowed &&
					same(preview.effectiveScopes, documentScope("doc-a")),
				"preview_historical_data_window_authorized",
			);
			check(
				(await rpc<Preview>("packs.preview", { id: pack.id }, true))
					.previewFingerprint === preview.previewFingerprint,
				"preview_hash_stable",
			);
			await denyHTTP(
				"packs.activate",
				{ id: pack.id, expectedFingerprint: "0".repeat(64) },
				true,
				400,
			);
			pack = await rpc<ContextPack>(
				"packs.activate",
				{ id: pack.id, expectedFingerprint: preview.previewFingerprint },
				true,
			);
			check(
				pack.status === "active" &&
					pack.previewFingerprint === preview.previewFingerprint,
				"activate_exact_preview_hash_pack_dto",
			);
			const stats = await rpc<{
				byKind: { load: number; cite: number; call: number };
			}>("audit.stats");
			check(
				stats.byKind.load === 0 &&
					stats.byKind.cite === 0 &&
					stats.byKind.call === 0,
				"creation_preview_activation_not_copy_or_runtime_load",
			);
		});
		await step("08_once_only_keys_real_sdk_pack_and_b_denials", async () => {
			keyA = remember(
				(await rpc<{ key: string }>("agents.issueKey", { id: a.id }, true)).key,
			);
			keyB = remember(
				(await rpc<{ key: string }>("agents.issueKey", { id: b.id }, true)).key,
			);
			check(
				/^ctx_agent_[a-f0-9]{64}$/.test(keyA) && keyA !== keyB,
				"distinct_once_returned_agent_keys",
			);
			leakFree(
				await rpc<AgentDTO[]>("agents.list"),
				"agent_list_never_returns_raw_keys",
			);
			await denyHTTP("grants.upsert", {}, true, 401, "", {
				authorization: `Bearer ${keyA}`,
			});
			clientA = await sdk(keyA);
			clientB = await sdk(keyB);
			check(
				same(
					(await clientA.listTools()).tools.map((entry) => entry.name),
					TOOLS,
				),
				"real_sdk_five_gateway_tools",
			);
			const search = await tool<{ capabilities: { id: string }[] }>(
				clientA,
				"capability.search",
			);
			check(
				search.capabilities.some((record) => record.id === skill.id) &&
					!search.capabilities.some((record) => record.id === secondSkill.id),
				"sdk_search_only_effectively_granted_targets",
			);
			firstRead = await tool<PackResult>(clientA, "context.pack", {
				packId: pack.id,
			});
			check(
				same(firstRead.scopes, documentScope("doc-a")) &&
					same(firstRead.pack.grantIds, [target.id]) &&
					firstRead.lease?.agentId === a.id &&
					firstRead.lease.packId === pack.id &&
					firstRead.lease.expiresAt > Date.now() &&
					same(firstRead.lease.scopes, firstRead.scopes),
				"sdk_own_effective_pack_scope_and_real_lease",
			);
			check(
				/^ctx_lease_[a-f0-9]{64}$/.test(firstRead.leaseToken ?? ""),
				"sdk_once_only_lease_credential",
			);
			remember(firstRead.leaseToken!);
			check(
				(await leases()).some(
					(lease) =>
						lease.id === firstRead.lease!.id && lease.status === "issued",
				),
				"http_lease_issuance_persisted_not_consumption",
			);
			await tool(clientB, "capability.search", {}, "forbidden");
			const denied = await tool<{ traceId: string }>(
				clientB,
				"context.pack",
				{ packId: pack.id },
				"forbidden",
			);
			deniedTrace = denied.traceId;
			await denyHTTP(
				"leases.issue",
				{ packId: pack.id, agentId: b.id },
				true,
				400,
			);
		});
		await step(
			"09_request_owner_decision_repack_idempotency_reject_expire",
			async () => {
				requested = await tool<ActionResult>(
					clientA,
					"capability.request",
					actionInput("doc-b", "m1-approve"),
				);
				check(
					requested.action.status === "awaiting_approval",
					"capability_request_requires_owner_decision",
				);
				await tool(clientA, "context.pack", dynamicPack("doc-b"), "forbidden");
				const pending = await rpc<ActionDTO>("actions.get", {
					id: requested.action.id,
				});
				check(
					pending.agentId === a.id &&
						pending.capabilityId === secondSkill.id &&
						pending.payloadHash.length === 64,
					"owner_http_canonical_action_hash",
				);
				await denyHTTP(
					"actions.decide",
					{
						id: pending.id,
						decision: "approved",
						expectedHash: "0".repeat(64),
					},
					true,
					400,
				);
				approved = await rpc<ActionDTO>(
					"actions.decide",
					{
						id: pending.id,
						decision: "approved",
						expectedHash: pending.payloadHash,
					},
					true,
				);
				check(
					approved.status === "succeeded" &&
						typeof approved.result?.grantId === "string" &&
						approved.result.version === 1,
					"owner_decision_returns_new_grant_id_version",
				);
				approvedGrant = (
					await rpc<GrantDTO[]>("grants.list", { agentId: a.id })
				).find((grant) => grant.id === approved.result!.grantId)!;
				check(
					approvedGrant && same(approvedGrant.scopes, documentScope("doc-b")),
					"approved_grant_exact_read_boundary",
				);
				const repeated = await rpc<ActionDTO>(
					"actions.decide",
					{
						id: pending.id,
						decision: "approved",
						expectedHash: pending.payloadHash,
					},
					true,
				);
				const repeatedGrants = await rpc<GrantDTO[]>("grants.list", {
					agentId: a.id,
				});
				check(
					same(repeated.result, approved.result) &&
						repeatedGrants.length === 3 &&
						repeatedGrants.find((grant) => grant.id === approvedGrant.id)
							?.version === approvedGrant.version,
					"duplicate_decision_idempotent_no_extra_grant_or_version",
				);
				check(
					(
						await tool<ActionResult>(clientA, "action.status", {
							requestId: pending.id,
						})
					).action.status === "succeeded",
					"sdk_action_status_uses_request_id",
				);
				check(
					same(
						(
							await tool<PackResult>(clientA, "context.pack", {
								packId: pack.id,
							})
						).scopes,
						documentScope("doc-a"),
					),
					"old_pack_never_gains_new_grant_scope",
				);
				check(
					same(
						(await leases()).find((lease) => lease.id === firstRead.lease!.id)
							?.scopes,
						documentScope("doc-a"),
					),
					"old_lease_never_widens_after_approval",
				);
				secondRead = await tool<PackResult>(
					clientA,
					"context.pack",
					dynamicPack("doc-b"),
				);
				remember(secondRead.leaseToken!);
				check(
					secondRead.pack.id !== pack.id &&
						same(secondRead.pack.grantIds, [approvedGrant.id]) &&
						same(secondRead.scopes, documentScope("doc-b")),
					"fresh_pack_lease_required_for_new_scope",
				);
				const rejection = await tool<ActionResult>(
					clientA,
					"capability.request",
					actionInput("doc-c", "m1-reject"),
				);
				const rejecting = await rpc<ActionDTO>("actions.get", {
					id: rejection.action.id,
				});
				const rejected = await rpc<ActionDTO>(
					"actions.decide",
					{
						id: rejecting.id,
						decision: "rejected",
						expectedHash: rejecting.payloadHash,
					},
					true,
				);
				check(
					rejected.status === "rejected" && rejected.result === null,
					"rejection_creates_no_grant",
				);
				await tool(clientA, "context.pack", dynamicPack("doc-c"), "forbidden");
				const expiresAt = Date.now() + 1200;
				const expiring = await tool<ActionResult>(
					clientA,
					"capability.request",
					actionInput("doc-d", "m1-expire", expiresAt),
				);
				const expiringDTO = await rpc<ActionDTO>("actions.get", {
					id: expiring.action.id,
				});
				// The production clock is real: wait only for this specifically created expiry boundary.
				await new Promise((resolve) =>
					setTimeout(resolve, Math.max(0, expiresAt - Date.now() + 30)),
				);
				check(
					(await rpc<ActionDTO>("actions.get", { id: expiring.action.id }))
						.status === "expired",
					"request_real_clock_expiry",
				);
				await denyHTTP(
					"actions.decide",
					{
						id: expiringDTO.id,
						decision: "approved",
						expectedHash: expiringDTO.payloadHash,
					},
					true,
					400,
				);
				await tool(clientA, "context.pack", dynamicPack("doc-d"), "forbidden");
				check(
					same(
						(await rpc<GrantDTO[]>("grants.list", { agentId: a.id })).find(
							(grant) => grant.id === approvedGrant.id,
						)?.scopes,
						documentScope("doc-b"),
					),
					"rejected_expired_requests_never_expand_grant",
				);
				await tool(
					clientA,
					"action.request",
					{
						...actionInput("doc-b", "m1-external"),
						actionType: "send",
						external: true,
					},
					"not_available_in_phase",
				);
				await tool(
					clientA,
					"capability.request",
					{ ...actionInput("doc-b", "m1-secret-error"), reason: keyA },
					"invalid_arguments",
				);
			},
		);
		await step(
			"10_revoke_pause_rotate_old_credentials_and_isolation",
			async () => {
				await rpc("grants.revoke", { id: target.id }, true);
				await leaseRevoked(firstRead.lease!.id);
				await tool(clientA, "context.pack", { packId: pack.id }, "forbidden");
				check(
					(await leases()).find((lease) => lease.id === secondRead.lease!.id)
						?.status === "issued",
					"unrelated_doc_b_lease_not_revoked_with_doc_a",
				);
				check(
					same(
						(
							await tool<PackResult>(clientA, "context.pack", {
								packId: secondRead.pack.id,
							})
						).scopes,
						documentScope("doc-b"),
					),
					"unrelated_doc_b_authority_still_works",
				);
				await rpc("packs.revoke", { id: secondRead.pack.id }, true);
				await leaseRevoked(secondRead.lease!.id);
				await tool(
					clientA,
					"context.pack",
					{ packId: secondRead.pack.id },
					"forbidden",
				);
				const pausedRead = await tool<PackResult>(
					clientA,
					"context.pack",
					dynamicPack("doc-b"),
				);
				remember(pausedRead.leaseToken!);
				await rpc("agents.pause", { id: a.id }, true);
				await leaseRevoked(pausedRead.lease!.id);
				await deniedSDK(clientA);
				await rpc("agents.resume", { id: a.id }, true);
				const beforeRotation = await tool<PackResult>(clientA, "context.pack", {
					packId: pausedRead.pack.id,
				});
				remember(beforeRotation.leaseToken!);
				const newKey = remember(
					(await rpc<{ key: string }>("agents.issueKey", { id: a.id }, true))
						.key,
				);
				check(newKey !== keyA, "rotation_new_one_time_key");
				await leaseRevoked(beforeRotation.lease!.id);
				await deniedSDK(clientA);
				clientA = await sdk(newKey);
				const afterRotation = await tool<PackResult>(clientA, "context.pack", {
					packId: pausedRead.pack.id,
				});
				remember(afterRotation.leaseToken!);
				check(
					same(afterRotation.scopes, documentScope("doc-b")),
					"new_key_retains_unrelated_approved_grant",
				);
				livePersonalPack = afterRotation.pack.id;
				await rpc("agents.revokeKey", { id: a.id }, true);
				await leaseRevoked(afterRotation.lease!.id);
				await deniedSDK(clientA);
				const survivingGrants = await rpc<GrantDTO[]>("grants.list", {
					agentId: a.id,
				});
				check(
					survivingGrants.find((grant) => grant.id === approvedGrant.id)
						?.status === "active" &&
						survivingGrants.find((grant) => grant.id === approvedGrant.id)
							?.version === approvedGrant.version &&
						survivingGrants.find((grant) => grant.id === platformGrant.id)
							?.version === platformGrant.version &&
						(await rpc<AgentDTO[]>("agents.list")).find(
							(agent) => agent.id === b.id,
						)?.hasKey === true,
					"key_lifecycle_does_not_revoke_other_grants_or_agents",
				);
				await tool(clientB, "capability.search", {}, "forbidden"); // B still authenticates, but never acquires authority.
				// Lease is not an MCP identity; do not confuse this 401 with validate/consume.
				let leaseRejected = false;
				try {
					await sdk(firstRead.leaseToken!);
				} catch (error) {
					leakFree(String(error), "sdk_old_lease_transport_error_redacted");
					leaseRejected = (error as { code?: unknown }).code === 401;
				}
				check(
					leaseRejected,
					"revoked_lease_cannot_substitute_for_agent_identity",
				);
			},
		);
		await step(
			"11_real_trace_query_replay_without_execution_or_double_count",
			async () => {
				const state = async () => ({
					stats: await rpc("audit.stats"),
					packs: await rpc("packs.list"),
					grants: await rpc("grants.list"),
					leases: await leases(),
					actions: await rpc("actions.list"),
				});
				const before = await state();
				for (const [traceId, result] of [
					[firstRead.traceId, "succeeded"],
					[deniedTrace, "denied"],
					[approved.result!.traceId, "succeeded"],
				] as const) {
					check(typeof traceId === "string", "native_trace_id_available");
					const queried = await rpc<Event[]>("audit.query", {
						traceId,
						limit: 1000,
					});
					const replayed = await rpc<Event[]>("audit.replay", { traceId });
					check(
						queried.length > 0 &&
							queried.every((event) => event.traceId === traceId) &&
							queried.some((event) => event.result === result),
						`native_trace_${result}_query`,
					);
					check(
						replayed.every((event) => event.traceId === traceId) &&
							same(
								replayed
									.filter((event) => event.source === "audit")
									.map((event) => event.id)
									.sort(),
								queried.map((event) => event.id).sort(),
							),
						"replay_same_trace_audit_ids",
					);
					leakFree(replayed, "replay_no_credentials");
				}
				const requestedEvents = await rpc<Event[]>("audit.query", {
					traceId: requested.traceId,
					limit: 1000,
				});
				const decisionEvents = await rpc<Event[]>("audit.query", {
					traceId: approved.result!.traceId,
					limit: 1000,
				});
				check(
					requestedEvents.some(
						(event) => event.requestId === requested.action.id,
					) &&
						decisionEvents.some(
							(event) =>
								event.requestId === requested.action.id &&
								event.policy.operation === "action.decide",
						),
					"request_decision_linked_by_request_id_native_distinct_traces",
				);
				check(
					same(await state(), before),
					"replay_read_only_no_activation_or_grant_or_lease_side_effects",
				);
				const events = await rpc<Event[]>("audit.query", { limit: 1000 });
				check(events.length < 1000, "audit_count_not_truncated");
				const stats = await rpc<{ byKind: Record<string, number> }>(
					"audit.stats",
				);
				for (const kind of ["load", "cite", "call", "deny", "writeback"])
					check(
						stats.byKind[kind] ===
							events.filter((event) => event.kind === kind).length,
						`audit_${kind}_linked_evidence_not_double_counted`,
					);
				leakFree(events, "audit_no_credentials_or_passwords");
			},
		);
		await step(
			"12_personal_read_user_binding_revoke_all_and_real_logout",
			async () => {
				await denyHTTP(
					"personalTokens.create",
					{
						name: "Invalid write",
						scopes: [
							{
								resourceType: "document",
								resourceIds: ["doc-b"],
								actions: ["write"],
							},
						],
					},
					true,
					400,
				);
				await denyHTTP(
					"personalTokens.create",
					{ name: "Nonowner", scopes: documentScope("doc-b") },
					true,
					403,
					otherCookie,
				);
				const mint = async () => {
					const issued = await rpc<{
						token: { id: string; scopes: Scope[] };
						secret: string;
					}>(
						"personalTokens.create",
						{
							name: "Synthetic M1 read",
							scopes: documentScope("doc-b"),
							ttlSeconds: 600,
						},
						true,
					);
					remember(issued.secret);
					check(
						issued.token.scopes.every((scope) =>
							scope.actions.every((action) => action === "read"),
						),
						"personal_token_read_only",
					);
					return issued;
				};
				const issued = await mint();
				const sibling = await mint();
				await denyHTTP(
					"personalTokens.revoke",
					{ id: issued.token.id },
					true,
					403,
					otherCookie,
				);
				await denyHTTP("personalTokens.list", undefined, false, 401, "", {
					authorization: `Bearer ${issued.secret}`,
				});
				await denyHTTP("grants.upsert", {}, true, 401, "", {
					authorization: `Bearer ${issued.secret}`,
				});
				leakFree(
					await rpc("personalTokens.list"),
					"personal_token_list_no_raw_secrets",
				);
				const personal = await sdk(issued.secret);
				const siblingClient = await sdk(sibling.secret);
				check(
					same(
						(await personal.listTools()).tools.map((entry) => entry.name),
						["capability.search", "context.pack", "action.status"],
					),
					"personal_only_three_read_tools",
				);
				const read = await tool<PackResult>(personal, "context.pack", {
					packId: livePersonalPack,
				});
				check(
					same(read.scopes, documentScope("doc-b")) &&
						read.lease === undefined &&
						read.leaseToken === undefined &&
						read.pack.grantIds === undefined,
					"personal_read_pack_no_agent_lease_or_grant_inheritance",
				);
				await tool(
					personal,
					"capability.request",
					actionInput("doc-b", "personal-forbidden"),
					"forbidden",
				);
				check(
					(
						await tool<ActionResult>(personal, "action.status", {
							requestId: approved.id,
						})
					).action.id === approved.id,
					"personal_reads_only_bound_users_agent_action",
				);
				check(
					(
						await rpc<Event[]>("audit.query", {
							actor: ownerUserId,
							limit: 1000,
						})
					).some(
						(event) =>
							event.policy.operation === "personal.authenticate" &&
							event.result === "allowed",
					),
					"personal_identity_real_owner_user_binding_evidence",
				);
				check(
					(
						await rpc<{ revokedCount: number }>(
							"personalTokens.revokeAll",
							{},
							true,
						)
					).revokedCount === 2,
					"owner_revoke_all_personal_tokens",
				);
				await deniedSDK(personal);
				await deniedSDK(siblingClient);
				const logoutToken = await mint();
				const logoutClient = await sdk(logoutToken.secret);
				const logout = await request(
					`${fixture!.daemonURL}/api/auth/sign-out`,
					"POST",
					{},
				);
				check(logout.ok, "daemon_proxy_real_better_auth_signout");
				await logout.arrayBuffer();
				await denyHTTP("owner.status", undefined, false, 401);
				const session = await request(
					`${fixture!.authURL}/api/auth/get-session?disableCookieCache=true`,
				);
				check(
					session.ok && (await session.json()) === null,
					"auth_4343_old_signed_session_really_invalidated",
				);
				await deniedSDK(logoutClient);
			},
		);
	} catch (error) {
		steps.push({ name: currentStep, passed: false });
		if (!(error instanceof SmokeFailure))
			checks.push({
				name: `${currentStep}_unexpected_failure_redacted`,
				passed: false,
			});
		else if (!checks.some((entry) => !entry.passed))
			checks.push({ name: error.message, passed: false });
	} finally {
		const results = await Promise.allSettled(
			clients.map(async ({ client, transport }) => {
				const closed = await Promise.allSettled([
					client.close(),
					transport.close(),
				]);
				if (closed.some((result) => result.status === "rejected"))
					throw new SmokeFailure("sdk_cleanup");
			}),
		);
		try {
			await fixture?.stop();
			checks.push({ name: "fixture_owned_resources_stopped", passed: true });
		} catch {
			checks.push({ name: "fixture_owned_resources_stopped", passed: false });
		}
		checks.push({
			name: "all_sdk_resources_closed",
			passed: results.every((result) => result.status === "fulfilled"),
		});
		clearTimeout(timeout);
		process.removeListener("SIGINT", abort);
		process.removeListener("SIGTERM", abort);
		cookie = "";
		otherCookie = "";
		keyA = "";
		keyB = "";
		sensitive.length = 0;
	}
	const summary = {
		steps,
		passed: checks.filter((entry) => entry.passed).length,
		failed: checks.filter((entry) => !entry.passed).length,
		checks,
	};
	console.log(JSON.stringify(summary)); // Fixed check names/booleans only, never SDK errors or response bodies.
	return summary;
}

if (import.meta.main) {
	const summary = await runM1Smoke();
	if (
		summary.failed > 0 ||
		summary.steps.length !== 12 ||
		summary.steps.some((step) => !step.passed)
	)
		process.exitCode = 1;
}
