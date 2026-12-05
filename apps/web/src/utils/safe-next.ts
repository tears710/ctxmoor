export function safeNext(value: string | undefined, origin: string) {
	if (
		!value?.startsWith("/") ||
		value.startsWith("//") ||
		// biome-ignore lint/suspicious/noControlCharactersInRegex: Reject controls before URL parsing can strip them.
		/[\\\u0000-\u001f\u007f-\u009f]/.test(value) ||
		/%(?:0[0-9a-f]|1[0-9a-f]|7f|5c)|%c2%[89][0-9a-f]/i.test(value)
	)
		return null;

	try {
		const base = new URL(origin);
		const target = new URL(value, base);
		if (target.origin !== base.origin || target.pathname.startsWith("//")) {
			return null;
		}
		return `${target.pathname}${target.search}${target.hash}`;
	} catch {
		return null;
	}
}
