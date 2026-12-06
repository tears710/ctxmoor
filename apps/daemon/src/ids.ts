/**
 * `<prefix>_<id>` identifiers without an external ULID dependency. The suffix
 * is lowercase base36 time + random hex, which satisfies `idSchema` (spec §5)
 * and keeps rough time ordering for logs.
 */
export function createId(prefix: string): string {
	const random = Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) =>
		byte.toString(16).padStart(2, "0"),
	).join("");
	return `${prefix}_${Date.now().toString(36)}${random}`;
}
