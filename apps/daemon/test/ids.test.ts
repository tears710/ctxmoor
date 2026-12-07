import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { ID_PREFIXES, idSchema } from "@ctxmoor/core";
import { createId } from "../src/ids";
import { newUlid } from "../src/scanner/ids";
import { newId, ulid } from "../src/services/ids";

const MODULE_PATH = join(import.meta.dir, "../src/services/ids.ts");
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const AT = 1_700_000_000_000;
const TIME_CHARS = 10;
const RANDOM_CHARS = 16;

/** Prefixes passed to `newId` by daemon call sites. */
const NEW_ID_PREFIXES = [
	"action",
	"audit",
	"cfb",
	"ev",
	"eval",
	"lease",
	"pack",
	"pver",
	"share",
	"trace",
] as const;

/** Prefixes passed to `createId` (or its injectable alias) by daemon call sites. */
const CREATE_ID_PREFIXES = [
	"agent",
	"cev",
	"clm",
	"cred",
	"doc",
	"ent",
	"grant",
	"im",
	"mcp",
	"mpack",
	"mpv",
	"ptok",
	"rel",
	"skill",
	"snap",
	"src",
	"term",
	"toolgrant",
	"trace",
	"twin",
] as const;

function timeOf(value: string): number {
	let out = 0;
	for (const char of value.slice(0, TIME_CHARS)) {
		out = out * 32 + ALPHABET.indexOf(char);
	}
	return out;
}

function randomOf(value: string): bigint {
	let out = 0n;
	for (const char of value.slice(TIME_CHARS)) {
		out = out * 32n + BigInt(ALPHABET.indexOf(char));
	}
	return out;
}

const CHILD_HELPERS = `
	const ALPHABET = ${JSON.stringify(ALPHABET)};
	const timeOf = (value) => {
		let out = 0;
		for (const char of value.slice(0, ${TIME_CHARS})) out = out * 32 + ALPHABET.indexOf(char);
		return out;
	};
	const randomOf = (value) => {
		let out = 0n;
		for (const char of value.slice(${TIME_CHARS})) out = out * 32n + BigInt(ALPHABET.indexOf(char));
		return out;
	};
`;

/**
 * `lastTime` / `lastRandom` are module-level, and `bun test` runs every file in
 * one process, so counter assertions run in a child to stay independent of the
 * ids other suites already drew.
 */
function runIdsChild<T>(body: string): T {
	const source = `
		const ids = await import(${JSON.stringify(MODULE_PATH)});
		${CHILD_HELPERS}
		const result = await (async () => {${body}})();
		process.stdout.write(JSON.stringify(result));
	`;
	const proc = Bun.spawnSync({
		cmd: [process.execPath, "-e", source],
		cwd: process.cwd(),
		env: { ...process.env },
		stdout: "pipe",
		stderr: "pipe",
	});
	if (proc.exitCode !== 0) {
		throw new Error(`ids child failed: ${proc.stderr.toString()}`);
	}
	return JSON.parse(proc.stdout.toString()) as T;
}

describe("ulid shape", () => {
	test("is 26 Crockford base32 characters split 10 time + 16 random", () => {
		const value = ulid(AT);
		expect(value).toHaveLength(TIME_CHARS + RANDOM_CHARS);
		expect([...value].every((char) => ALPHABET.includes(char))).toBe(true);
	});

	test("never emits the I, L, O, U characters Crockford excludes", () => {
		for (let index = 0; index < 200; index += 1) {
			const value = ulid(AT + index);
			expect(value).not.toMatch(/[ILOU]/);
		}
	});

	test("round-trips the injected timestamp through the time prefix", () => {
		for (const at of [0, 1, 31, 32, AT, 2 ** 48 - 1]) {
			expect(timeOf(ulid(at))).toBe(at);
		}
	});

	test("draws a fresh random component for each new millisecond", () => {
		const values = new Set<string>();
		for (let index = 0; index < 300; index += 1) {
			values.add(ulid(AT + index).slice(TIME_CHARS));
		}
		expect(values.size).toBe(300);
	});

	test("newId joins prefix and ulid with one underscore", () => {
		const value = newId("ev", AT);
		expect(value.startsWith("ev_")).toBe(true);
		expect(value.slice(3)).toHaveLength(TIME_CHARS + RANDOM_CHARS);
		expect(timeOf(value.slice(3))).toBe(AT);
	});

	test("newId without a timestamp reads the wall clock", () => {
		const before = Date.now();
		const value = newId("lease");
		const after = Date.now();
		const at = timeOf(value.slice("lease_".length));
		expect(at).toBeGreaterThanOrEqual(before);
		expect(at).toBeLessThanOrEqual(after);
	});

	test("ulid without a timestamp reads the wall clock", () => {
		const before = Date.now();
		const at = timeOf(ulid());
		expect(at).toBeGreaterThanOrEqual(before);
		expect(at).toBeLessThanOrEqual(Date.now());
	});

	test("passes the prefix through verbatim without validating it", () => {
		expect(newId("", AT).startsWith("_")).toBe(true);
		expect(newId("Ev", AT).startsWith("Ev_")).toBe(true);
		expect(idSchema.safeParse(newId("", AT)).success).toBe(false);
		expect(idSchema.safeParse(newId("Ev", AT)).success).toBe(false);
	});
});

describe("ulid timestamp guards", () => {
	test("clamps a negative timestamp to zero", () => {
		expect(timeOf(ulid(-1))).toBe(0);
		expect(timeOf(ulid(-AT))).toBe(0);
		expect(ulid(-1)).toHaveLength(TIME_CHARS + RANDOM_CHARS);
	});

	test("floors a fractional timestamp", () => {
		expect(timeOf(ulid(AT + 0.9))).toBe(AT);
		expect(timeOf(ulid(1.9))).toBe(1);
	});

	test("clamps negative infinity but not NaN or positive infinity", () => {
		expect(ulid(Number.NEGATIVE_INFINITY)).toHaveLength(
			TIME_CHARS + RANDOM_CHARS,
		);
		expect(timeOf(ulid(Number.NEGATIVE_INFINITY))).toBe(0);
		expect(ulid(Number.NaN)).not.toHaveLength(TIME_CHARS + RANDOM_CHARS);
		expect(ulid(Number.POSITIVE_INFINITY)).not.toHaveLength(
			TIME_CHARS + RANDOM_CHARS,
		);
	});

	test("does not mask the time prefix to 48 bits", () => {
		expect(ulid(2 ** 48 - 1).slice(0, TIME_CHARS)).toBe("7ZZZZZZZZZ");
		expect(ulid(2 ** 48).slice(0, TIME_CHARS)).toBe("8000000000");
		expect(ulid(2 ** 48)).toHaveLength(TIME_CHARS + RANDOM_CHARS);
	});

	test("wraps the time prefix modulo 32^10 past the encodable range", () => {
		expect(ulid(Number.MAX_SAFE_INTEGER).slice(0, TIME_CHARS)).toBe(
			"ZZZZZZZZZZ",
		);
		expect(timeOf(ulid(32 ** 10))).toBe(0);
	});
});

describe("ulid monotonic counter", () => {
	test("increments the random component by exactly one within a millisecond", () => {
		const result = runIdsChild<{ deltas: string[]; times: number[] }>(`
			const values = [];
			for (let index = 0; index < 6; index += 1) values.push(ids.ulid(${AT}));
			const deltas = [];
			for (let index = 1; index < values.length; index += 1) {
				deltas.push(String(randomOf(values[index]) - randomOf(values[index - 1])));
			}
			return { deltas, times: values.map(timeOf) };
		`);
		expect(result.deltas).toEqual(["1", "1", "1", "1", "1"]);
		expect(result.times).toEqual([AT, AT, AT, AT, AT, AT]);
	});

	test("keeps 1000 same-millisecond draws unique and strictly increasing", () => {
		const result = runIdsChild<{ unique: number; ordered: boolean }>(`
			const values = [];
			for (let index = 0; index < 1000; index += 1) values.push(ids.ulid(${AT}));
			const sorted = [...values].sort();
			return {
				unique: new Set(values).size,
				ordered: sorted.every((value, index) => value === values[index]),
			};
		`);
		expect(result.unique).toBe(1000);
		expect(result.ordered).toBe(true);
	});

	test("re-randomizes instead of incrementing when the millisecond advances", () => {
		const result = runIdsChild<{ delta: string; times: number[] }>(`
			const first = ids.ulid(${AT});
			const second = ids.ulid(${AT});
			const next = ids.ulid(${AT + 1});
			return {
				delta: String(randomOf(next) - randomOf(second)),
				times: [timeOf(first), timeOf(second), timeOf(next)],
			};
		`);
		expect(result.delta).not.toBe("1");
		expect(result.times).toEqual([AT, AT, AT + 1]);
	});

	test("sorts lexicographically in timestamp order across milliseconds", () => {
		const ordered = runIdsChild<boolean>(`
			const values = [];
			for (let index = 0; index < 12; index += 1) {
				values.push(ids.ulid(${AT} + index));
				values.push(ids.ulid(${AT} + index));
			}
			const sorted = [...values].sort();
			return sorted.every((value, index) => value === values[index]);
		`);
		expect(ordered).toBe(true);
	});

	test("a backwards clock re-randomizes and breaks lexicographic order", () => {
		const result = runIdsChild<{
			ordered: boolean;
			incremented: boolean;
			times: number[];
		}>(`
			const later = ids.ulid(${AT});
			const earlier = ids.ulid(${AT - 1000});
			return {
				ordered: earlier > later,
				incremented: randomOf(earlier) - randomOf(later) === 1n,
				times: [timeOf(later), timeOf(earlier)],
			};
		`);
		expect(result.ordered).toBe(false);
		expect(result.incremented).toBe(false);
		expect(result.times).toEqual([AT, AT - 1000]);
	});

	test("two processes do not share the counter", () => {
		const body = `
			const first = ids.ulid(${AT});
			const second = ids.ulid(${AT});
			return {
				first: String(randomOf(first)),
				step: String(randomOf(second) - randomOf(first)),
			};
		`;
		const left = runIdsChild<{ first: string; step: string }>(body);
		const right = runIdsChild<{ first: string; step: string }>(body);
		expect(left.step).toBe("1");
		expect(right.step).toBe("1");
		expect(left.first).not.toBe(right.first);
	});

	test("newId shares the counter with ulid in the same process", () => {
		const deltas = runIdsChild<string[]>(`
			const a = ids.ulid(${AT});
			const b = ids.newId("ev", ${AT}).slice(3);
			const c = ids.ulid(${AT});
			return [
				String(randomOf(b) - randomOf(a)),
				String(randomOf(c) - randomOf(b)),
			];
		`);
		expect(deltas).toEqual(["1", "1"]);
	});
});

describe("row id schema conformance", () => {
	test("every newId call-site prefix satisfies idSchema", () => {
		for (const prefix of NEW_ID_PREFIXES) {
			expect(idSchema.safeParse(newId(prefix, AT)).success).toBe(true);
		}
	});

	test("every createId call-site prefix satisfies idSchema", () => {
		for (const prefix of CREATE_ID_PREFIXES) {
			expect(idSchema.safeParse(createId(prefix)).success).toBe(true);
		}
	});

	test("every registered ID_PREFIXES value satisfies idSchema", () => {
		for (const prefix of Object.values(ID_PREFIXES)) {
			expect(idSchema.safeParse(newId(prefix, AT)).success).toBe(true);
		}
	});

	test("a scan run id built from newUlid satisfies idSchema", () => {
		expect(idSchema.safeParse(`scan_${newUlid(AT)}`).success).toBe(true);
	});

	test("the longest prefixes stay inside the 64 character ceiling", () => {
		expect(newId("toolgrant", AT).length).toBeLessThanOrEqual(64);
		expect(createId("toolgrant").length).toBeLessThanOrEqual(64);
		expect(`scan_${newUlid(AT)}`.length).toBeLessThanOrEqual(64);
	});

	test("idSchema checks shape, not membership in ID_PREFIXES", () => {
		const registered = Object.values(ID_PREFIXES) as string[];
		expect(registered).not.toContain("pver");
		expect(registered).not.toContain("trace");
		expect(idSchema.safeParse(newId("pver", AT)).success).toBe(true);
		expect(idSchema.safeParse(createId("twin")).success).toBe(true);
		expect(registered).not.toContain("twin");
	});
});

describe("id generator divergence", () => {
	test("createId emits base36 time plus 16 hex characters", () => {
		const before = Date.now();
		const value = createId("agent");
		const suffix = value.slice("agent_".length);
		expect(suffix).toMatch(/^[0-9a-z]+[0-9a-f]{16}$/);
		const at = Number.parseInt(suffix.slice(0, -16), 36);
		expect(at).toBeGreaterThanOrEqual(before);
		expect(at).toBeLessThanOrEqual(Date.now());
	});

	test("createId draws distinct ids across 500 calls", () => {
		const values = new Set<string>();
		for (let index = 0; index < 500; index += 1) {
			values.add(createId("clm"));
		}
		expect(values.size).toBe(500);
	});

	test("createId suffixes are lowercase while ulid suffixes are uppercase", () => {
		const suffix = createId("skill").slice("skill_".length);
		expect(suffix).toBe(suffix.toLowerCase());
		const value = ulid(AT);
		expect(value).toBe(value.toUpperCase());
	});

	test("newUlid encodes the same 48-bit time prefix as ulid", () => {
		for (const at of [0, 1, AT, 2 ** 48 - 1]) {
			expect(timeOf(newUlid(at))).toBe(at);
			expect(newUlid(at)).toHaveLength(TIME_CHARS + RANDOM_CHARS);
		}
	});

	test("newUlid has no monotonic counter for same-millisecond draws", () => {
		let previous = newUlid(AT);
		const values = [previous];
		const steps: bigint[] = [];
		for (let index = 0; index < 3; index += 1) {
			const next = newUlid(AT);
			values.push(next);
			steps.push(randomOf(next) - randomOf(previous));
			previous = next;
		}
		expect(new Set(values).size).toBe(values.length);
		expect(steps.every((step) => step === 1n)).toBe(false);
	});

	test("newUlid does not clamp non-integer timestamps the way ulid does", () => {
		expect(ulid(1.5)).toHaveLength(TIME_CHARS + RANDOM_CHARS);
		expect(timeOf(ulid(1.5))).toBe(1);
		expect(newUlid(1.5)).not.toHaveLength(TIME_CHARS + RANDOM_CHARS);
		expect(newUlid(-1)).not.toHaveLength(TIME_CHARS + RANDOM_CHARS);
		expect(ulid(-1)).toHaveLength(TIME_CHARS + RANDOM_CHARS);
	});
});
