import { afterEach, describe, expect, test } from "bun:test";
import { type ActionStatus, idSchema } from "@ctxmoor/core";
import { eq } from "drizzle-orm";
import type { DaemonDatabase } from "../src/db/client";
import { actionRequests } from "../src/db/schema";
import {
	type ActionRequestInput,
	classifyRequest,
	createActionRequest,
	decideActionRequest,
	getActionRequest,
	listActionRequests,
	resolveActionFacts,
	toActionDto,
} from "../src/services/action-service";
import { ContextError } from "../src/services/errors";
import {
	CODEX,
	createHarness,
	type Harness,
	QODER,
	START,
} from "./fixtures/ctx5";

const EMAIL = "owner@example.com";
const REDACTED_EMAIL = "[REDACTED:email]";
const NON_PENDING: ActionStatus[] = [
	"approved",
	"denied",
	"executing",
	"executed",
	"failed",
	"unknown",
	"cancelled",
];

const harnesses: Harness[] = [];

function harness(): Harness {
	const created = createHarness();
	harnesses.push(created);
	return created;
}

afterEach(() => {
	for (const current of harnesses.splice(0)) {
		current.close();
	}
});

function request(
	db: DaemonDatabase,
	overrides: Partial<ActionRequestInput> = {},
	now: () => number = () => START,
) {
	return createActionRequest(
		db,
		{
			agentId: QODER,
			actionType: "note.read",
			approval: "auto",
			...overrides,
		},
		now,
	);
}

function rowOf(db: DaemonDatabase, id: string) {
	return db
		.select()
		.from(actionRequests)
		.where(eq(actionRequests.id, id))
		.get();
}

function setStatus(db: DaemonDatabase, id: string, status: ActionStatus) {
	db.update(actionRequests)
		.set({ status })
		.where(eq(actionRequests.id, id))
		.run();
}

/** `level` counts nesting from the payload root: a top-level key is level 1. */
function deepPayload(level: number): Record<string, unknown> {
	let value: unknown = EMAIL;
	for (let index = 1; index < level; index++) {
		value = { k: value };
	}
	return { top: value };
}

function leafAt(payload: Record<string, unknown>, level: number): unknown {
	let current: unknown = payload.top;
	for (let index = 1; index < level; index++) {
		if (current === null) {
			return null;
		}
		current = (current as Record<string, unknown>).k;
	}
	return current;
}

describe("resolveActionFacts inference", () => {
	test("a neutral action resolves to no risk facts", () => {
		const facts = resolveActionFacts("note.read", null);
		expect(facts.writesSystem).toBe(false);
		expect(facts.externallyVisible).toBe(false);
		expect(facts.sensitive).toBe(false);
		expect(facts.reversible).toBeUndefined();
		expect(facts.targetScope).toBeUndefined();
	});

	test("always returns the five fact keys", () => {
		expect(Object.keys(resolveActionFacts("note.read", null))).toEqual([
			"targetScope",
			"writesSystem",
			"reversible",
			"externallyVisible",
			"sensitive",
		]);
	});

	test("write verbs in the action type set writesSystem", () => {
		for (const actionType of [
			"file.write",
			"record.create",
			"row.update",
			"note.remove",
			"table.drop",
			"config.set",
			"file.move",
			"file.rename",
			"grant.revoke",
		]) {
			expect(resolveActionFacts(actionType, null).writesSystem).toBe(true);
		}
	});

	test("Chinese write verbs set writesSystem", () => {
		for (const actionType of [
			"文件.写",
			"文件.创建",
			"文件.更新",
			"文件.删除",
			"文件.授权",
			"文件.撤销",
		]) {
			expect(resolveActionFacts(actionType, null).writesSystem).toBe(true);
		}
	});

	test("the target contributes to the same haystack as the action type", () => {
		const facts = resolveActionFacts("note.read", "notes/delete-me.md");
		expect(facts.writesSystem).toBe(true);
		expect(facts.reversible).toBe(false);
	});

	test("matching is case-insensitive", () => {
		expect(resolveActionFacts("FILE.WRITE", null).writesSystem).toBe(true);
		expect(
			resolveActionFacts("note.read", "SHARED/NOTES.MD").externallyVisible,
		).toBe(true);
	});

	test("a null target contributes nothing", () => {
		expect(resolveActionFacts("note.read", null)).toEqual(
			resolveActionFacts("note.read", ""),
		);
	});

	test("external verbs set externallyVisible", () => {
		for (const actionType of [
			"email.send",
			"webhook.post",
			"message.publish",
			"file.upload",
			"note.share",
		]) {
			expect(resolveActionFacts(actionType, null).externallyVisible).toBe(true);
		}
	});

	test("Chinese external verbs set externallyVisible", () => {
		for (const actionType of [
			"note.发信",
			"消息.发送",
			"note.发布",
			"note.外发",
			"note.推送",
			"note.转账",
		]) {
			expect(resolveActionFacts(actionType, null).externallyVisible).toBe(true);
		}
	});

	test("secret nouns set sensitive", () => {
		for (const actionType of [
			"credential.read",
			"secret.rotate",
			"token.count",
			"password.reset",
			"api_key.read",
			"apikey.read",
			"api-key.read",
		]) {
			expect(resolveActionFacts(actionType, null).sensitive).toBe(true);
		}
	});

	test("Chinese secret nouns set sensitive", () => {
		for (const actionType of ["凭据.read", "密钥.read", "密码.read"]) {
			expect(resolveActionFacts(actionType, null).sensitive).toBe(true);
		}
	});

	test("irreversible verbs force reversible to false", () => {
		for (const actionType of [
			"file.delete",
			"note.remove",
			"table.drop",
			"email.send",
			"message.publish",
			"account.pay",
			"grant.revoke",
		]) {
			expect(resolveActionFacts(actionType, null).reversible).toBe(false);
		}
	});

	test("Chinese irreversible verbs force reversible to false", () => {
		for (const actionType of [
			"note.删除",
			"消息.发送",
			"note.发布",
			"note.转账",
			"文件.撤销",
		]) {
			expect(resolveActionFacts(actionType, null).reversible).toBe(false);
		}
	});

	test("a write verb that is not irreversible leaves reversible unset", () => {
		const facts = resolveActionFacts("file.write", null);
		expect(facts.writesSystem).toBe(true);
		expect(facts.reversible).toBeUndefined();
	});

	test("targetScope is passed through, never inferred from the target", () => {
		expect(
			resolveActionFacts("note.read", "external:smtp").targetScope,
		).toBeUndefined();
		expect(
			resolveActionFacts("note.read", null, { targetScope: "external" })
				.targetScope,
		).toBe("external");
		expect(
			resolveActionFacts("file.delete", null, { targetScope: "internal" })
				.targetScope,
		).toBe("internal");
	});
});

describe("resolveActionFacts escalation only", () => {
	test("writesSystem false cannot suppress a write verb", () => {
		expect(
			resolveActionFacts("file.write", null, { writesSystem: false })
				.writesSystem,
		).toBe(true);
	});

	test("externallyVisible false cannot suppress an external verb", () => {
		expect(
			resolveActionFacts("email.send", null, { externallyVisible: false })
				.externallyVisible,
		).toBe(true);
	});

	test("sensitive false cannot suppress a secret noun", () => {
		expect(
			resolveActionFacts("credential.read", null, { sensitive: false })
				.sensitive,
		).toBe(true);
	});

	test("reversible true cannot restore an irreversible verb", () => {
		expect(
			resolveActionFacts("file.delete", null, { reversible: true }).reversible,
		).toBe(false);
	});

	test("caller facts can escalate a neutral action", () => {
		const facts = resolveActionFacts("note.read", null, {
			writesSystem: true,
			externallyVisible: true,
			sensitive: true,
		});
		expect(facts.writesSystem).toBe(true);
		expect(facts.externallyVisible).toBe(true);
		expect(facts.sensitive).toBe(true);
	});

	test("reversible true survives when no irreversible verb matches", () => {
		expect(
			resolveActionFacts("note.read", null, { reversible: true }).reversible,
		).toBe(true);
	});

	test("reversible false survives and is not rewritten to true", () => {
		expect(
			resolveActionFacts("note.read", null, { reversible: false }).reversible,
		).toBe(false);
	});

	test("only the literal true escalates a boolean fact", () => {
		const facts = resolveActionFacts("note.read", null, {
			writesSystem: undefined,
			externallyVisible: undefined,
			sensitive: undefined,
		});
		expect(facts.writesSystem).toBe(false);
		expect(facts.externallyVisible).toBe(false);
		expect(facts.sensitive).toBe(false);
	});
});

describe("classifyRequest risk levels", () => {
	test("a neutral read is g1", () => {
		expect(classifyRequest("note.read", null)).toBe("g1");
	});

	test("a system write is g2", () => {
		expect(classifyRequest("file.write", "notes/a.md")).toBe("g2");
	});

	test("targetScope system is g2 without any write verb", () => {
		expect(classifyRequest("note.read", null, { targetScope: "system" })).toBe(
			"g2",
		);
	});

	test("an irreversible action is g3", () => {
		expect(classifyRequest("file.delete", "notes/a.md")).toBe("g3");
	});

	test("an externally visible action is g3", () => {
		expect(classifyRequest("webhook.post", null)).toBe("g3");
	});

	test("a sensitive action is g3", () => {
		expect(classifyRequest("credential.read", null)).toBe("g3");
	});

	test("targetScope external is g3", () => {
		expect(
			classifyRequest("note.read", null, { targetScope: "external" }),
		).toBe("g3");
	});

	test("caller reversible false is g3", () => {
		expect(classifyRequest("note.read", null, { reversible: false })).toBe(
			"g3",
		);
	});

	test("g3 outranks a system write", () => {
		expect(
			classifyRequest("file.delete", null, { targetScope: "system" }),
		).toBe("g3");
		expect(classifyRequest("file.write", null, { sensitive: true })).toBe("g3");
		expect(
			classifyRequest("file.write", null, { targetScope: "external" }),
		).toBe("g3");
	});

	test("an agent cannot downgrade a delete by claiming it is reversible", () => {
		expect(
			classifyRequest("file.delete", null, {
				reversible: true,
				writesSystem: false,
				externallyVisible: false,
				sensitive: false,
			}),
		).toBe("g3");
	});

	test("an agent can escalate a neutral read", () => {
		expect(classifyRequest("note.read", null, { sensitive: true })).toBe("g3");
		expect(classifyRequest("note.read", null, { writesSystem: true })).toBe(
			"g2",
		);
	});

	test("substring matches escalate read-only types (existing over-approximation)", () => {
		// "offset" and "dataset" contain "set"; "token" is a secret noun.
		expect(classifyRequest("offset.read", null)).toBe("g2");
		expect(classifyRequest("dataset.read", null)).toBe("g2");
		expect(classifyRequest("token.count", null)).toBe("g3");
	});

	test("a target that merely mentions payment wording escalates to g3", () => {
		expect(classifyRequest("note.read", "payload.json")).toBe("g3");
		expect(classifyRequest("note.read", "shared/notes.md")).toBe("g3");
	});
});

describe("createActionRequest payload redaction", () => {
	test("an omitted payload still records a null reason", () => {
		const h = harness();
		expect(request(h.db).payload).toEqual({ reason: null });
	});

	test("an empty payload object still records a null reason", () => {
		const h = harness();
		expect(request(h.db, { payload: {} }).payload).toEqual({ reason: null });
	});

	test("the reason is always present and defaults to null", () => {
		const h = harness();
		expect(request(h.db, { payload: { a: 1 } }).payload).toEqual({
			a: 1,
			reason: null,
		});
	});

	test("emails are redacted in string values", () => {
		const h = harness();
		const created = request(h.db, { payload: { to: EMAIL } });
		expect(created.payload.to).toBe(REDACTED_EMAIL);
	});

	test("the reason is redacted too", () => {
		const h = harness();
		const created = request(h.db, { reason: `mail ${EMAIL}` });
		expect(created.payload.reason).toBe(`mail ${REDACTED_EMAIL}`);
	});

	test("phones, agent keys, api keys and bearer tokens are redacted", () => {
		const h = harness();
		const created = request(h.db, {
			payload: {
				phone: "13800138000",
				agent: "ctx_agent_0123456789abcdef",
				api: "sk-abcdefghijklmn",
				header: "Bearer abcdefghij",
			},
		});
		expect(created.payload).toEqual({
			phone: "[REDACTED:phone]",
			agent: "[REDACTED:agent_key]",
			api: "[REDACTED:api_key]",
			header: "Bearer [REDACTED:token]",
			reason: null,
		});
	});

	test("key=value secrets are redacted while the key name is kept", () => {
		const h = harness();
		const created = request(h.db, { payload: { note: "password=hunter2" } });
		expect(created.payload.note).toBe("password=[REDACTED:secret]");
	});

	test("object keys are redacted as well as values", () => {
		const h = harness();
		const created = request(h.db, {
			payload: { [EMAIL]: "v", "password=hunter2": "w" },
		});
		expect(created.payload).toEqual({
			[REDACTED_EMAIL]: "v",
			"password=[REDACTED:secret]": "w",
			reason: null,
		});
	});

	test("nested objects and arrays are redacted", () => {
		const h = harness();
		const created = request(h.db, {
			payload: { list: [EMAIL, { inner: EMAIL }], deep: { inner: EMAIL } },
		});
		expect(created.payload.list).toEqual([
			REDACTED_EMAIL,
			{ inner: REDACTED_EMAIL },
		]);
		expect(created.payload.deep).toEqual({ inner: REDACTED_EMAIL });
	});

	test("non-string primitives are preserved", () => {
		const h = harness();
		const created = request(h.db, {
			payload: { count: 3, ok: true, nothing: null, text: "plain" },
		});
		expect(created.payload).toEqual({
			count: 3,
			ok: true,
			nothing: null,
			text: "plain",
			reason: null,
		});
	});

	test("undefined values disappear because JSON drops them", () => {
		const h = harness();
		const created = request(h.db, { payload: { gone: undefined, kept: 1 } });
		expect(Object.keys(created.payload)).toEqual(["kept", "reason"]);
	});

	test("values up to nesting level six are redacted", () => {
		const h = harness();
		for (let level = 1; level <= 6; level++) {
			const created = request(h.db, { payload: deepPayload(level) });
			expect(leafAt(created.payload, level)).toBe(REDACTED_EMAIL);
		}
	});

	test("values past nesting level six become null instead of leaking", () => {
		const h = harness();
		for (const level of [7, 8]) {
			const created = request(h.db, { payload: deepPayload(level) });
			expect(leafAt(created.payload, level)).toBeNull();
		}
	});

	test("array nesting counts toward the same depth budget", () => {
		const h = harness();
		const created = request(h.db, {
			payload: { a: [[[[[[EMAIL]]]]]] },
		});
		expect(created.payload.a).toEqual([[[[[[null]]]]]]);
	});

	test("the stored column keeps valid JSON without the secret", () => {
		const h = harness();
		const created = request(h.db, {
			payload: { to: EMAIL, note: "password=hunter2" },
			reason: EMAIL,
		});
		const stored = rowOf(h.db, created.id)?.payloadJson ?? "";
		expect(stored).not.toContain(EMAIL);
		expect(stored).not.toContain("hunter2");
		expect(JSON.parse(stored)).toEqual(created.payload);
	});

	test("redaction does not feed back into risk classification", () => {
		const h = harness();
		const created = request(h.db, {
			actionType: "note.read",
			payload: { text: "delete everything and send it out" },
		});
		expect(created.riskLevel).toBe("g1");
	});
});

describe("createActionRequest persistence", () => {
	test("ids use the action prefix and satisfy idSchema", () => {
		const h = harness();
		const created = request(h.db);
		expect(created.id.startsWith("action_")).toBe(true);
		expect(created.id.slice("action_".length)).toHaveLength(26);
		expect(idSchema.safeParse(created.id).success).toBe(true);
	});

	test("two requests in the same millisecond get distinct ids", () => {
		const h = harness();
		const ids = new Set(Array.from({ length: 20 }, () => request(h.db).id));
		expect(ids.size).toBe(20);
	});

	test("a new row starts undecided and unexecuted", () => {
		const h = harness();
		const created = request(h.db);
		const row = rowOf(h.db, created.id);
		expect(row?.decidedBy).toBeNull();
		expect(row?.decidedAt).toBeNull();
		expect(row?.receiptJson).toBeNull();
		expect(row?.executedAt).toBeNull();
		expect(row?.executionError).toBeNull();
	});

	test("createdAt and updatedAt both follow the injected clock", () => {
		const h = harness();
		h.clock.set(START + 5_000);
		const created = request(h.db, {}, h.clock.now);
		const row = rowOf(h.db, created.id);
		expect(created.createdAt).toBe(START + 5_000);
		expect(row?.createdAt).toBe(START + 5_000);
		expect(row?.updatedAt).toBe(START + 5_000);
	});

	test("the default clock reads the wall clock at call time", () => {
		const h = harness();
		const before = Date.now();
		const created = createActionRequest(h.db, {
			agentId: QODER,
			actionType: "note.read",
			approval: "auto",
		});
		const after = Date.now();
		expect(created.createdAt).toBeGreaterThanOrEqual(before);
		expect(created.createdAt).toBeLessThanOrEqual(after);
	});

	test("g1 and g2 under auto approval are approved immediately", () => {
		const h = harness();
		expect(request(h.db, { actionType: "note.read" }).status).toBe("approved");
		expect(request(h.db, { actionType: "file.write" }).status).toBe("approved");
	});

	test("g3 under auto approval waits for an owner", () => {
		const h = harness();
		const created = request(h.db, { actionType: "file.delete" });
		expect(created.riskLevel).toBe("g3");
		expect(created.status).toBe("pending");
	});

	test("always approval keeps a g1 request pending", () => {
		const h = harness();
		const created = request(h.db, { approval: "always" });
		expect(created.riskLevel).toBe("g1");
		expect(created.status).toBe("pending");
	});

	test("always approval keeps a g2 request pending", () => {
		const h = harness();
		expect(
			request(h.db, { actionType: "file.write", approval: "always" }).status,
		).toBe("pending");
	});

	test("an omitted target is stored as null", () => {
		const h = harness();
		const created = request(h.db);
		expect(created.target).toBeNull();
		expect(rowOf(h.db, created.id)?.target).toBeNull();
	});

	test("an explicit null target is stored as null", () => {
		const h = harness();
		expect(request(h.db, { target: null }).target).toBeNull();
	});

	test("an empty string target is preserved, not coerced to null", () => {
		const h = harness();
		const created = request(h.db, { target: "" });
		expect(created.target).toBe("");
		expect(rowOf(h.db, created.id)?.target).toBe("");
	});

	test("the stored risk level matches classifyRequest", () => {
		const h = harness();
		const created = request(h.db, {
			actionType: "email.send",
			target: "smtp:out",
		});
		expect(rowOf(h.db, created.id)?.riskLevel).toBe(
			classifyRequest("email.send", "smtp:out"),
		);
	});

	test("the returned dto matches the stored row", () => {
		const h = harness();
		const created = request(h.db, { payload: { a: 1 } });
		const row = rowOf(h.db, created.id);
		expect(row).toBeDefined();
		expect(created).toEqual(toActionDto(row as NonNullable<typeof row>));
	});

	test("an unknown agent is rejected by the foreign key", () => {
		const h = harness();
		expect(() =>
			request(h.db, { agentId: "agent_01ARZ3NDEKTSV4RRFFQ69G5F99" }),
		).toThrow();
	});
});

describe("listActionRequests", () => {
	test("an empty queue returns an empty list", () => {
		const h = harness();
		expect(listActionRequests(h.db)).toEqual([]);
	});

	test("rows come back newest first", () => {
		const h = harness();
		request(h.db, { target: "old" }, () => START);
		request(h.db, { target: "mid" }, () => START + 1);
		request(h.db, { target: "new" }, () => START + 2);
		expect(listActionRequests(h.db).map((item) => item.target)).toEqual([
			"new",
			"mid",
			"old",
		]);
	});

	test("rows sharing a timestamp all precede older rows", () => {
		const h = harness();
		request(h.db, { target: "old" }, () => START);
		request(h.db, { target: "tie-a" }, () => START + 1);
		request(h.db, { target: "tie-b" }, () => START + 1);
		const listed = listActionRequests(h.db).map((item) => item.target);
		expect(listed.slice(0, 2).sort()).toEqual(["tie-a", "tie-b"]);
		expect(listed[2]).toBe("old");
	});

	test("the status filter narrows the queue", () => {
		const h = harness();
		const pending = request(h.db, { actionType: "file.delete" });
		request(h.db, { actionType: "note.read" });
		const listed = listActionRequests(h.db, { status: "pending" });
		expect(listed.map((item) => item.id)).toEqual([pending.id]);
	});

	test("the agent filter narrows the queue", () => {
		const h = harness();
		request(h.db, { agentId: QODER });
		const other = request(h.db, { agentId: CODEX });
		const listed = listActionRequests(h.db, { agentId: CODEX });
		expect(listed.map((item) => item.id)).toEqual([other.id]);
	});

	test("both filters apply together", () => {
		const h = harness();
		request(h.db, { agentId: QODER, actionType: "file.delete" });
		const wanted = request(h.db, { agentId: CODEX, actionType: "file.delete" });
		request(h.db, { agentId: CODEX, actionType: "note.read" });
		const listed = listActionRequests(h.db, {
			agentId: CODEX,
			status: "pending",
		});
		expect(listed.map((item) => item.id)).toEqual([wanted.id]);
	});

	test("a status nobody holds returns an empty list", () => {
		const h = harness();
		request(h.db);
		expect(listActionRequests(h.db, { status: "executed" })).toEqual([]);
	});

	test("the default limit is one hundred rows", () => {
		const h = harness();
		for (let index = 0; index <= 100; index++) {
			request(h.db, { target: `t${index}` }, () => START + index);
		}
		const listed = listActionRequests(h.db);
		expect(listed).toHaveLength(100);
		expect(listed[0]?.target).toBe("t100");
		expect(listed.map((item) => item.target)).not.toContain("t0");
	});

	test("an explicit limit truncates after ordering", () => {
		const h = harness();
		request(h.db, { target: "old" }, () => START);
		request(h.db, { target: "new" }, () => START + 1);
		expect(listActionRequests(h.db, { limit: 1 }).map((i) => i.target)).toEqual(
			["new"],
		);
	});

	test("the limit applies after the filter, not before", () => {
		const h = harness();
		request(h.db, { actionType: "note.read" }, () => START + 2);
		const pending = request(h.db, { actionType: "file.delete" }, () => START);
		const listed = listActionRequests(h.db, { status: "pending", limit: 1 });
		expect(listed.map((item) => item.id)).toEqual([pending.id]);
	});

	test("limit zero returns nothing", () => {
		const h = harness();
		request(h.db);
		expect(listActionRequests(h.db, { limit: 0 })).toEqual([]);
	});

	test("a negative limit drops the oldest row instead of failing", () => {
		const h = harness();
		request(h.db, { target: "old" }, () => START);
		request(h.db, { target: "new" }, () => START + 1);
		// slice(0, -1) semantics; routers/actions.ts blocks this with z.min(1).
		expect(
			listActionRequests(h.db, { limit: -1 }).map((i) => i.target),
		).toEqual(["new"]);
	});

	test("listed rows are dtos without the raw json columns", () => {
		const h = harness();
		request(h.db, { payload: { a: 1 } });
		const [first] = listActionRequests(h.db);
		expect(first).toBeDefined();
		expect(Object.hasOwn(first as object, "payloadJson")).toBe(false);
		expect(Object.hasOwn(first as object, "receiptJson")).toBe(false);
		expect(first?.payload).toEqual({ a: 1, reason: null });
	});
});

describe("decideActionRequest", () => {
	test("approving a pending request records the owner and the clock", () => {
		const h = harness();
		const created = request(h.db, { actionType: "file.delete" });
		h.clock.set(START + 1_000);
		const decided = decideActionRequest(
			h.db,
			created.id,
			"approved",
			"owner",
			h.clock.now,
		);
		expect(decided.status).toBe("approved");
		expect(decided.decidedBy).toBe("owner");
		expect(decided.decidedAt).toBe(START + 1_000);
	});

	test("denying a pending request records the denial", () => {
		const h = harness();
		const created = request(h.db, { actionType: "file.delete" });
		const decided = decideActionRequest(
			h.db,
			created.id,
			"denied",
			"owner",
			() => START + 2_000,
		);
		expect(decided.status).toBe("denied");
		expect(decided.decidedAt).toBe(START + 2_000);
	});

	test("the decision is persisted with updatedAt but not createdAt", () => {
		const h = harness();
		const created = request(h.db, { actionType: "file.delete" });
		decideActionRequest(h.db, created.id, "approved", "owner", () => START + 7);
		const row = rowOf(h.db, created.id);
		expect(row?.status).toBe("approved");
		expect(row?.decidedBy).toBe("owner");
		expect(row?.decidedAt).toBe(START + 7);
		expect(row?.updatedAt).toBe(START + 7);
		expect(row?.createdAt).toBe(START);
	});

	test("a decision leaves payload, risk and execution columns untouched", () => {
		const h = harness();
		const created = request(h.db, {
			actionType: "file.delete",
			payload: { a: 1 },
		});
		const before = rowOf(h.db, created.id);
		decideActionRequest(h.db, created.id, "approved", "owner", () => START + 7);
		const after = rowOf(h.db, created.id);
		expect(after?.payloadJson).toBe(before?.payloadJson);
		expect(after?.riskLevel).toBe(before?.riskLevel);
		expect(after?.receiptJson).toBeNull();
		expect(after?.executedAt).toBeNull();
		expect(after?.executionError).toBeNull();
	});

	test("the returned dto matches the stored row", () => {
		const h = harness();
		const created = request(h.db, { actionType: "file.delete" });
		const decided = decideActionRequest(
			h.db,
			created.id,
			"approved",
			"owner",
			() => START + 7,
		);
		const row = rowOf(h.db, created.id);
		expect(decided).toEqual(toActionDto(row as NonNullable<typeof row>));
	});

	test("the default clock reads the wall clock at call time", () => {
		const h = harness();
		const created = request(h.db, { actionType: "file.delete" });
		const before = Date.now();
		const decided = decideActionRequest(h.db, created.id, "approved", "owner");
		const after = Date.now();
		expect(decided.decidedAt).toBeGreaterThanOrEqual(before);
		expect(decided.decidedAt).toBeLessThanOrEqual(after);
	});

	test("an unknown id raises NOT_FOUND naming the id", () => {
		const h = harness();
		expect(() =>
			decideActionRequest(h.db, "action_missing", "approved", "owner"),
		).toThrow(/action request not found: action_missing/);
	});

	test("the error is a ContextError with the NOT_FOUND code", () => {
		const h = harness();
		try {
			decideActionRequest(h.db, "action_missing", "approved", "owner");
			throw new Error("expected a throw");
		} catch (error) {
			expect(error).toBeInstanceOf(ContextError);
			expect((error as ContextError).code).toBe("NOT_FOUND");
		}
	});

	for (const status of NON_PENDING) {
		test(`a ${status} request cannot be decided`, () => {
			const h = harness();
			const created = request(h.db);
			setStatus(h.db, created.id, status);
			expect(() =>
				decideActionRequest(h.db, created.id, "approved", "owner"),
			).toThrow(
				`action request is ${status}; only pending requests can be decided`,
			);
		});
	}

	test("a rejected decision carries the INVALID_STATE code", () => {
		const h = harness();
		const created = request(h.db);
		setStatus(h.db, created.id, "executed");
		try {
			decideActionRequest(h.db, created.id, "approved", "owner");
			throw new Error("expected a throw");
		} catch (error) {
			expect((error as ContextError).code).toBe("INVALID_STATE");
		}
	});

	test("a failed decision does not write anything", () => {
		const h = harness();
		const created = request(h.db);
		setStatus(h.db, created.id, "cancelled");
		expect(() =>
			decideActionRequest(h.db, created.id, "approved", "owner"),
		).toThrow();
		const row = rowOf(h.db, created.id);
		expect(row?.status).toBe("cancelled");
		expect(row?.decidedBy).toBeNull();
		expect(row?.decidedAt).toBeNull();
	});

	test("a second decision on the same request is rejected", () => {
		const h = harness();
		const created = request(h.db, { actionType: "file.delete" });
		decideActionRequest(h.db, created.id, "approved", "owner", () => START);
		expect(() =>
			decideActionRequest(h.db, created.id, "denied", "owner"),
		).toThrow(/only pending/);
		expect(rowOf(h.db, created.id)?.status).toBe("approved");
	});

	test("an owner may decide another agent's request", () => {
		const h = harness();
		const created = request(h.db, {
			agentId: CODEX,
			actionType: "file.delete",
		});
		expect(
			decideActionRequest(h.db, created.id, "approved", "owner", () => START)
				.status,
		).toBe("approved");
	});

	test("an empty decidedBy is accepted at the service layer", () => {
		const h = harness();
		const created = request(h.db, { actionType: "file.delete" });
		// routers/actions.ts blocks this with z.string().min(1).
		expect(
			decideActionRequest(h.db, created.id, "approved", "", () => START)
				.decidedBy,
		).toBe("");
	});
});

describe("getActionRequest", () => {
	test("an agent reads its own request", () => {
		const h = harness();
		const created = request(h.db, { payload: { a: 1 } });
		expect(getActionRequest(h.db, QODER, created.id)).toEqual(created);
	});

	test("another agent's request looks exactly like a missing one", () => {
		const h = harness();
		const created = request(h.db, { agentId: QODER });
		expect(() => getActionRequest(h.db, CODEX, created.id)).toThrow(
			`action request not found: ${created.id}`,
		);
	});

	test("an unknown id raises NOT_FOUND", () => {
		const h = harness();
		try {
			getActionRequest(h.db, QODER, "action_missing");
			throw new Error("expected a throw");
		} catch (error) {
			expect(error).toBeInstanceOf(ContextError);
			expect((error as ContextError).code).toBe("NOT_FOUND");
		}
	});

	test("a decided request stays readable by its owner", () => {
		const h = harness();
		const created = request(h.db, { actionType: "file.delete" });
		decideActionRequest(h.db, created.id, "denied", "owner", () => START + 1);
		expect(getActionRequest(h.db, QODER, created.id).status).toBe("denied");
	});

	test("every status is readable, including cancelled and unknown", () => {
		const h = harness();
		for (const status of NON_PENDING) {
			const created = request(h.db);
			setStatus(h.db, created.id, status);
			expect(getActionRequest(h.db, QODER, created.id).status).toBe(status);
		}
	});

	test("reading does not mutate the row", () => {
		const h = harness();
		const created = request(h.db);
		const before = rowOf(h.db, created.id);
		getActionRequest(h.db, QODER, created.id);
		expect(rowOf(h.db, created.id)).toEqual(before);
	});

	test("the payload read back is the redacted one", () => {
		const h = harness();
		const created = request(h.db, { payload: { to: EMAIL } });
		expect(getActionRequest(h.db, QODER, created.id).payload.to).toBe(
			REDACTED_EMAIL,
		);
	});
});

describe("toActionDto", () => {
	test("projects exactly the thirteen dto fields", () => {
		const h = harness();
		const created = request(h.db);
		expect(Object.keys(created)).toEqual([
			"id",
			"agentId",
			"actionType",
			"target",
			"payload",
			"riskLevel",
			"status",
			"decidedBy",
			"decidedAt",
			"receipt",
			"executedAt",
			"executionError",
			"createdAt",
		]);
	});

	test("never exposes updatedAt or the raw json columns", () => {
		const h = harness();
		const created = request(h.db);
		expect(Object.hasOwn(created, "updatedAt")).toBe(false);
		expect(Object.hasOwn(created, "payloadJson")).toBe(false);
		expect(Object.hasOwn(created, "receiptJson")).toBe(false);
	});

	test("a malformed payload degrades to an empty object", () => {
		const h = harness();
		const created = request(h.db);
		const row = rowOf(h.db, created.id);
		const dto = toActionDto({
			...(row as NonNullable<typeof row>),
			payloadJson: "{not json",
		});
		expect(dto.payload).toEqual({});
	});

	test("null, empty and non-object payloads degrade to an empty object", () => {
		const h = harness();
		const created = request(h.db);
		const row = rowOf(h.db, created.id) as NonNullable<
			ReturnType<typeof rowOf>
		>;
		// null is outside the column type but reaches parseObject from raw SQL.
		for (const payloadJson of [null, "", "[]", '"text"', "42", "null"]) {
			expect(
				toActionDto({ ...row, payloadJson } as typeof row).payload,
			).toEqual({});
		}
	});

	test("a null receipt stays null", () => {
		const h = harness();
		const created = request(h.db);
		expect(created.receipt).toBeNull();
	});

	test("an empty receipt string is treated as absent, not as an object", () => {
		const h = harness();
		const created = request(h.db);
		const row = rowOf(h.db, created.id) as NonNullable<
			ReturnType<typeof rowOf>
		>;
		expect(toActionDto({ ...row, receiptJson: "" }).receipt).toBeNull();
	});

	test("a malformed receipt degrades to an empty object", () => {
		const h = harness();
		const created = request(h.db);
		const row = rowOf(h.db, created.id) as NonNullable<
			ReturnType<typeof rowOf>
		>;
		expect(toActionDto({ ...row, receiptJson: "{oops" }).receipt).toEqual({});
	});

	test("a valid receipt is parsed", () => {
		const h = harness();
		const created = request(h.db);
		const row = rowOf(h.db, created.id) as NonNullable<
			ReturnType<typeof rowOf>
		>;
		expect(toActionDto({ ...row, receiptJson: '{"ok":true}' }).receipt).toEqual(
			{ ok: true },
		);
	});

	test("nullable execution fields pass through unchanged", () => {
		const h = harness();
		const created = request(h.db);
		const row = rowOf(h.db, created.id) as NonNullable<
			ReturnType<typeof rowOf>
		>;
		const dto = toActionDto({
			...row,
			executedAt: START + 3,
			executionError: "boom",
			decidedBy: "owner",
			decidedAt: START + 1,
		});
		expect(dto.executedAt).toBe(START + 3);
		expect(dto.executionError).toBe("boom");
		expect(dto.decidedBy).toBe("owner");
		expect(dto.decidedAt).toBe(START + 1);
	});
});
