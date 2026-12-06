import { afterEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { activationEvidence } from "../src/db/schema";
import { appRouter } from "../src/routers";
import { ContextError, type CreatePackInput } from "../src/services";
import {
	createHarness,
	GRANT,
	type Harness,
	QODER,
	SERVER,
	SKILL,
	START,
} from "./fixtures/ctx5";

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

function packInput(): CreatePackInput {
	return {
		task: "准备周三客户会",
		scopes: ["mcp:github"],
		grantIds: [GRANT],
		capabilityRefs: [SERVER, SKILL],
		ttlSeconds: 3600,
		tokenBudget: 4000,
	};
}

function activePackWithLease(h: Harness) {
	const pack = h.services.compiler.create(packInput());
	h.services.compiler.preview(pack.id);
	h.services.compiler.activate(pack.id);
	const { lease } = h.services.leases.issue({
		packId: pack.id,
		agentId: QODER,
	});
	return { pack, lease };
}

const TRACE = "trace_01ARZ3NDEKTSV4RRFFQ69G5F10";

describe("audit writer", () => {
	test("replay returns every evidence kind in chronological order", () => {
		const h = harness();
		const { pack, lease } = activePackWithLease(h);
		const kinds = ["load", "cite", "call", "deny", "writeback"] as const;

		for (const kind of kinds) {
			h.services.audit.record({
				traceId: TRACE,
				actor: `agent:${QODER}`,
				kind,
				result: kind === "deny" ? "denied" : "ok",
				ref: `${kind}:ref`,
				packId: pack.id,
				leaseId: lease.id,
			});
			h.clock.advance(10);
		}

		const events = h.services.audit.replay(TRACE);
		expect(events).toHaveLength(kinds.length * 2);

		const ats = events.map((event) => event.at);
		expect([...ats].sort((a, b) => a - b)).toEqual(ats);

		const evidence = events.filter((event) => event.source === "evidence");
		expect(evidence.map((event) => event.kind)).toEqual([...kinds]);
		expect(evidence[3]?.result).toBe("denied");
		expect(evidence[0]?.packId).toBe(pack.id);
		expect(evidence[0]?.leaseId).toBe(lease.id);

		const audits = events.filter((event) => event.source === "audit");
		expect(audits.map((event) => event.result)).toEqual(
			kinds.map((kind) => `${kind}:${kind === "deny" ? "denied" : "ok"}`),
		);
		expect(audits[3]?.policy).toEqual({ kind: "deny", ref: "deny:ref" });
	});

	test("a failed audit write aborts the call and rolls back evidence", () => {
		const h = harness();
		const { pack } = activePackWithLease(h);
		const before = h.db.select().from(activationEvidence).all().length;

		h.sqlite.exec("DROP TABLE audit_events");

		try {
			h.services.audit.record({
				traceId: TRACE,
				actor: "daemon",
				kind: "call",
				result: "ok",
				packId: pack.id,
			});
			throw new Error("expected AUDIT_WRITE_FAILED");
		} catch (error) {
			expect(error).toBeInstanceOf(ContextError);
			expect((error as ContextError).code).toBe("AUDIT_WRITE_FAILED");
		}

		expect(h.db.select().from(activationEvidence).all().length).toBe(before);
	});

	test("denials raised by the lease issuer are queryable", () => {
		const h = harness();
		const pack = h.services.compiler.create(packInput());
		h.services.compiler.preview(pack.id);
		h.services.compiler.activate(pack.id);
		h.services.compiler.revoke(pack.id);

		try {
			h.services.leases.issue({ packId: pack.id, agentId: QODER });
		} catch {
			// expected PACK_REVOKED
		}

		const evidence = h.db
			.select()
			.from(activationEvidence)
			.where(eq(activationEvidence.kind, "deny"))
			.all();
		expect(evidence.length).toBe(1);
		expect(evidence[0]?.packId).toBe(pack.id);

		const replay = h.services.audit.replay(evidence[0]?.traceId ?? "");
		expect(replay).toHaveLength(2);
		expect(replay[0]?.source).toBe("evidence");
		expect(replay[0]?.kind).toBe("deny");
		expect(replay[1]?.source).toBe("audit");
	});
});

describe("audit router", () => {
	function caller(h: Harness) {
		return appRouter.createCaller({
			db: h.db,
			sqlite: h.sqlite,
			services: h.services,
		});
	}

	test("query filters by trace and replay returns the timeline", async () => {
		const h = harness();
		const { pack } = activePackWithLease(h);
		const trpc = caller(h);

		h.services.audit.record({
			traceId: TRACE,
			actor: "daemon",
			kind: "load",
			result: "ok",
			packId: pack.id,
		});
		h.clock.advance(5);
		h.services.audit.record({
			traceId: TRACE,
			actor: "daemon",
			kind: "deny",
			result: "denied",
			packId: pack.id,
		});
		h.clock.advance(5);
		h.services.audit.record({
			traceId: "trace_01ARZ3NDEKTSV4RRFFQ69G5F11",
			actor: "daemon",
			kind: "cite",
			result: "ok",
			packId: pack.id,
		});

		const queried = await trpc.audit.query({ traceId: TRACE });
		expect(queried).toHaveLength(2);
		expect(queried[0]?.occurredAt).toBe(START + 5);
		expect(queried.every((event) => event.traceId === TRACE)).toBe(true);

		const replayed = await trpc.audit.replay({ traceId: TRACE });
		expect(replayed.traceId).toBe(TRACE);
		expect(replayed.events).toHaveLength(4);
		expect(
			replayed.events
				.filter((event) => event.source === "evidence")
				.map((event) => event.kind),
		).toEqual(["load", "deny"]);
	});
});
