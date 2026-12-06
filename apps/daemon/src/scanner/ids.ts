const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** 48-bit millisecond prefix + 80 random bits, Crockford base32 (26 chars). */
export function newUlid(now: number = Date.now()): string {
	let time = "";
	let remainder = now;
	for (let index = 0; index < 10; index += 1) {
		time = `${CROCKFORD[remainder % 32]}${time}`;
		remainder = Math.floor(remainder / 32);
	}
	const bytes = new Uint8Array(16);
	crypto.getRandomValues(bytes);
	let random = "";
	for (const byte of bytes) {
		random += CROCKFORD[byte % 32];
	}
	return time + random;
}
