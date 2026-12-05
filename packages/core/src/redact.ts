const MASK = "[REDACTED]";

function maskValue(prefix: string, value: string): string {
	const quote = value[0];
	return `${prefix}${quote === '"' || quote === "'" ? `${quote}${MASK}${quote}` : MASK}`;
}

function maskAuthorization(prefix: string, value: string): string {
	const quote = value[0];
	const quoted = quote === '"' || quote === "'";
	const content = quoted ? value.slice(1, -1) : value;
	const scheme = /^(Bearer|Basic|Digest|Negotiate|NTLM)[ \t]+/i.exec(
		content,
	)?.[1];
	const masked = scheme ? `${scheme} ${MASK}` : MASK;
	return `${prefix}${quoted ? `${quote}${masked}${quote}` : masked}`;
}

export function redact(text: string): string {
	return text
		.replace(
			/\b((?:proxy[_-]?)?authorization["']?\s*[:=]\s*)("(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|[^\r\n]+)/gi,
			(_match, prefix: string, value: string) =>
				maskAuthorization(prefix, value),
		)
		.replace(
			/\b((?:set-cookie|cookie)["']?\s*[:=]\s*)("(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|[^\r\n]+)/gi,
			(_match, prefix: string, value: string) => maskValue(prefix, value),
		)
		.replace(
			/\b((?:[a-z][a-z0-9]*[_-])*(?:access[_-]?token|refresh[_-]?token|id[_-]?token|auth[_-]?token|lease[_-]?token|owner[_-]?token|console[_-]?token|agent[_-]?key|api[_-]?key|client[_-]?secret|secret[_-]?(?:access[_-]?)?key|token|secret|password)\b["']?\s*[:=]\s*)("(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|\[REDACTED\]|[^\s,;&}\])"']+)/gi,
			(_match, prefix: string, value: string) => maskValue(prefix, value),
		)
		.replace(/\b(Bearer)[ \t]+[a-z0-9._~+/-]+=*/gi, "$1 [REDACTED]")
		.replace(/\b(?:ctx_(?:agent|lease|owner)_|ctxmcp_live_)[a-z0-9._~-]+/gi, MASK)
		.replace(
			/\b(?:sk-(?:proj-)?[a-z0-9_-]{8,}|gh[pousr]_[a-z0-9_]{8,}|github_pat_[a-z0-9_]{8,}|xox[baprs]-[a-z0-9-]{8,})\b/gi,
			MASK,
		)
		.replace(/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, MASK)
		.replace(/\beyJ[a-z0-9_-]+\.[a-z0-9_-]+\.[a-z0-9_-]+\b/gi, MASK)
		.replace(
			/\b[a-z0-9.!#$%&'*+/?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+\b/gi,
			MASK,
		)
		.replace(
			/(?<![\w])(?:\+?86[ -]?)?1[3-9]\d[ -]?\d{4}[ -]?\d{4}(?![\w])/g,
			MASK,
		)
		.replace(
			/(?<![\w])(?:\+1[ .-]?)?(?:\(\d{3}\)[ .-]?|\d{3}[ .-])\d{3}[ .-]\d{4}(?![\w])/g,
			MASK,
		)
		.replace(/(?<![\w])\+[1-9]\d{0,2}(?:[ -]?\d){7,12}(?![\w])/g, MASK);
}
