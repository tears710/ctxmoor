interface RedactionRule {
	pattern: RegExp;
	replacement: string;
}

const RULES: RedactionRule[] = [
	{
		// JWT: three base64url segments.
		pattern: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
		replacement: "[REDACTED:jwt]",
	},
	{
		pattern: /\bctx_agent_[A-Za-z0-9_-]{6,}\b/g,
		replacement: "[REDACTED:agent_key]",
	},
	{
		pattern: /\b(?:sk|pk|rk)-[A-Za-z0-9_-]{12,}\b/g,
		replacement: "[REDACTED:api_key]",
	},
	{
		pattern: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
		replacement: "[REDACTED:github_token]",
	},
	{
		pattern: /\bAKIA[0-9A-Z]{16}\b/g,
		replacement: "[REDACTED:aws_key]",
	},
	{
		pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]+/g,
		replacement: "Bearer [REDACTED:token]",
	},
	{
		// key=value / key: "value" style secrets.
		pattern:
			/\b(api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|secret|password|token)(["']?\s*[:=]\s*["']?)([^\s"',;}]{4,})/gi,
		replacement: "$1$2[REDACTED:secret]",
	},
	{
		pattern: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
		replacement: "[REDACTED:email]",
	},
	{
		// Mainland China mobile number, optionally prefixed with +86.
		pattern: /(?<!\d)(?:\+?86[-\s]?)?1[3-9]\d{9}(?!\d)/g,
		replacement: "[REDACTED:phone]",
	},
];

/**
 * Removes phone numbers, emails, tokens and key material from logs and
 * evidence payloads (spec §6.1). Never used to decide authorization.
 */
export function redact(text: string): string {
	let output = text;
	for (const rule of RULES) {
		output = output.replace(rule.pattern, rule.replacement);
	}
	return output;
}
