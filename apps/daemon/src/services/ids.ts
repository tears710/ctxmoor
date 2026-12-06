import { randomBytes } from "node:crypto";

/**
 * ULID generation for `<prefix>_<ULID>` row ids (spec §5). Local implementation
 * keeps bun.lock untouched (CTX-2 owns the lockfile). Within one millisecond the
 * random component is incremented, so ids from the same table stay ordered.
 */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const RANDOM_MASK = (1n << 80n) - 1n;

let lastTime = -1;
let lastRandom = 0n;

function encodeTime(time: number): string {
	let out = "";
	let rest = time;
	for (let i = 0; i < 10; i++) {
		out = `${ALPHABET[rest % 32]}${out}`;
		rest = Math.floor(rest / 32);
	}
	return out;
}

function encodeRandom(value: bigint): string {
	let out = "";
	let rest = value;
	for (let i = 0; i < 16; i++) {
		out = `${ALPHABET[Number(rest % 32n)]}${out}`;
		rest /= 32n;
	}
	return out;
}

export function ulid(now: number = Date.now()): string {
	const time = Math.max(0, Math.floor(now));
	if (time === lastTime) {
		lastRandom += 1n;
	} else {
		lastTime = time;
		lastRandom = BigInt(`0x${randomBytes(10).toString("hex")}`);
	}
	return `${encodeTime(time)}${encodeRandom(lastRandom & RANDOM_MASK)}`;
}

export function newId(prefix: string, now?: number): string {
	return `${prefix}_${ulid(now)}`;
}
