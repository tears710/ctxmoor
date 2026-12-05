import { randomBytes } from "node:crypto";

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

export function newId(prefix: string, now: number = Date.now()): string {
	let value =
		(BigInt(Math.floor(now)) << 80n) |
		BigInt(`0x${randomBytes(10).toString("hex")}`);
	let suffix = "";
	for (let index = 0; index < 26; index++) {
		suffix = ALPHABET[Number(value & 31n)] + suffix;
		value >>= 5n;
	}
	return `${prefix}_${suffix}`;
}
