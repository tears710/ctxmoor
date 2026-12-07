import { afterEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { twins } from "../src/db/schema";
import {
	acceptPersonaVersion,
	approvePersonaVersion,
	listPersonaVersions,
	proposePersonaVersion,
	rejectPersonaVersion,
	rollbackPersonaVersion,
} from "../src/services/persona-version-service";
import { createHarness, type Harness, START } from "./fixtures/ctx5";

const harnesses: Harness[] = [];

function harness(): Harness {
	const created = createHarness();
	harnesses.push(created);
	return created;
}

afterEach(() => {
	for (const current of harnesses.splice(0)) current.close();
});

function seedTwin(h: Harness): string {
	const id = "twin_persona_test";
	h.db
		.insert(twins)
		.values({
			id,
			name: "persona-test",
			persona: "calm and concise",
			packId: null,
			scopesJson: JSON.stringify(["memory:test"]),
			grantIdsJson: JSON.stringify(["grant_keep"]),
			status: "active",
			createdAt: START,
			updatedAt: START,
		})
		.run();
	return id;
}

function twinPersona(h: Harness, id: string): string | null {
	return (
		h.db.select().from(twins).where(eq(twins.id, id)).get()?.persona ?? null
	);
}

describe("persona versions", () => {
	test("proposes, trials, accepts and archives without touching grants", async () => {
		const h = harness();
		const twinId = seedTwin(h);
		const versions = listPersonaVersions(h.db, twinId, h.clock.now);
		expect(versions).toHaveLength(1);
		expect(versions[0]).toMatchObject({
			version: 1,
			status: "active",
			content: "calm and concise",
		});

		const proposed = proposePersonaVersion(
			h.db,
			{
				twinId,
				content: "sharp and direct",
				note: "try sharper",
				proposedBy: "owner",
			},
			h.clock.now,
		);
		expect(proposed.status).toBe("proposed");
		expect(twinPersona(h, twinId)).toBe("calm and concise");

		const trial = approvePersonaVersion(
			h.db,
			proposed.id,
			"owner",
			h.clock.now,
		);
		expect(trial.status).toBe("trial");
		expect(twinPersona(h, twinId)).toBe("sharp and direct");

		const active = acceptPersonaVersion(
			h.db,
			proposed.id,
			"owner",
			h.clock.now,
		);
		expect(active.status).toBe("active");
		const after = listPersonaVersions(h.db, twinId, h.clock.now);
		expect(after.find((entry) => entry.version === 1)?.status).toBe("archived");
		expect(after.find((entry) => entry.version === 2)?.status).toBe("active");
		const twin = h.db.select().from(twins).where(eq(twins.id, twinId)).get();
		expect(JSON.parse(twin?.grantIdsJson ?? "[]")).toEqual(["grant_keep"]);
	});

	test("rejecting a trial restores the active persona", async () => {
		const h = harness();
		const twinId = seedTwin(h);
		const proposed = proposePersonaVersion(
			h.db,
			{ twinId, content: "wild", proposedBy: "owner" },
			h.clock.now,
		);
		approvePersonaVersion(h.db, proposed.id, "owner", h.clock.now);
		expect(twinPersona(h, twinId)).toBe("wild");
		const rejected = rejectPersonaVersion(
			h.db,
			proposed.id,
			"owner",
			h.clock.now,
		);
		expect(rejected.status).toBe("rejected");
		expect(twinPersona(h, twinId)).toBe("calm and concise");
	});

	test("rolls back to the parent version as a new active version", async () => {
		const h = harness();
		const twinId = seedTwin(h);
		const proposed = proposePersonaVersion(
			h.db,
			{ twinId, content: "sharp", proposedBy: "owner" },
			h.clock.now,
		);
		approvePersonaVersion(h.db, proposed.id, "owner", h.clock.now);
		acceptPersonaVersion(h.db, proposed.id, "owner", h.clock.now);

		const rolled = rollbackPersonaVersion(h.db, twinId, "owner", h.clock.now);
		expect(rolled.status).toBe("active");
		expect(rolled.content).toBe("calm and concise");
		expect(rolled.note).toContain("rollback");
		expect(twinPersona(h, twinId)).toBe("calm and concise");
		const versions = listPersonaVersions(h.db, twinId, h.clock.now);
		expect(versions.filter((entry) => entry.status === "active")).toHaveLength(
			1,
		);
	});

	test("allows only one proposal in flight", async () => {
		const h = harness();
		const twinId = seedTwin(h);
		proposePersonaVersion(
			h.db,
			{ twinId, content: "first", proposedBy: "owner" },
			h.clock.now,
		);
		expect(() =>
			proposePersonaVersion(
				h.db,
				{ twinId, content: "second", proposedBy: "owner" },
				h.clock.now,
			),
		).toThrow("in flight");
	});
});
