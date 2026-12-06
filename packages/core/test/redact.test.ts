import { describe, expect, test } from "bun:test";
import { redact } from "../src/redact";

describe("redact", () => {
	test("masks mainland mobile numbers", () => {
		expect(redact("call 13812345678 now")).toBe("call [REDACTED:phone] now");
		expect(redact("+86 13912345678")).toBe("[REDACTED:phone]");
	});

	test("masks emails", () => {
		expect(redact("owner@example.com")).toBe("[REDACTED:email]");
	});

	test("masks bearer tokens", () => {
		expect(redact("Authorization: Bearer abc123def456")).toBe(
			"Authorization: Bearer [REDACTED:token]",
		);
	});

	test("masks provider and agent keys", () => {
		expect(redact("sk-abcdefghijklmnopqrst")).toBe("[REDACTED:api_key]");
		expect(redact("ctx_agent_1234567890abcdef")).toBe("[REDACTED:agent_key]");
		expect(redact("ghp_abcdefghijklmnopqrstuvwxyz0123456789")).toBe(
			"[REDACTED:github_token]",
		);
		expect(redact("AKIAIOSFODNN7EXAMPLE")).toBe("[REDACTED:aws_key]");
	});

	test("masks JWTs", () => {
		const jwt =
			"eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U";
		expect(redact(jwt)).toBe("[REDACTED:jwt]");
	});

	test("masks key=value secrets", () => {
		expect(redact("api_key=super-secret-value")).toBe(
			"api_key=[REDACTED:secret]",
		);
		expect(redact('"token": "abcdef123456"')).toBe(
			'"token": "[REDACTED:secret]"',
		);
	});

	test("masks multiple secrets in one string", () => {
		const output = redact(
			"owner@example.com bearer Bearer abcdef123456 13812345678",
		);
		expect(output).toBe(
			"[REDACTED:email] bearer Bearer [REDACTED:token] [REDACTED:phone]",
		);
	});

	test("leaves clean text untouched", () => {
		const text = "scan finished with 3 agents in 1200ms";
		expect(redact(text)).toBe(text);
	});

	test("does not mask credential handles (they are not secrets)", () => {
		expect(redact("handle ctx_live_abcd1234")).toBe("handle ctx_live_abcd1234");
	});
});
