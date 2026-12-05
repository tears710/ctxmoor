import { describe, expect, test } from "bun:test";
import { redact } from "../src";

const MASK = "[REDACTED]";

describe("redact synthetic logs", () => {
	test.each([
		"synthetic.person+demo@example.invalid",
		"13900000000",
		"+86 139 0000 0000",
		"+1 (202) 555-0101",
		"202-555-0101",
		"+44 20 7946 0958",
		"ctx_agent_synthetic-only-token",
		"ctx_lease_synthetic-only-token",
		"ctx_owner_synthetic-only-token",
			"ctxmcp_live_synthetic-only-token",
		"sk-proj-synthetic-only-key",
		"ghp_synthetic_only_token",
		"github_pat_synthetic_only_token",
		"xoxb-synthetic-only-token",
		"AKIA0000000000000000",
		"eyJzeW50aGV0aWM.eyJ0ZXN0.signature",
	])("masks standalone sensitive value %s", (value) => {
		expect(redact(`value=${value}`)).toBe(`value=${MASK}`);
	});

	test.each([
		[
			"Authorization: Bearer synthetic-only-token",
			`Authorization: Bearer ${MASK}`,
		],
		[
			"authorization: bearer synthetic.token+/=",
			`authorization: bearer ${MASK}`,
		],
		[
			'{"Authorization":"Bearer synthetic-only-token"}',
			`{"Authorization":"Bearer ${MASK}"}`,
		],
		["Cookie: session=synthetic-only; preference=synthetic", `Cookie: ${MASK}`],
		[
			"Set-Cookie: session=synthetic-only; HttpOnly; Secure",
			`Set-Cookie: ${MASK}`,
		],
		[
			'{"cookie":"sid=synthetic-only; a=b","traceId":"trace_1"}',
			`{"cookie":"${MASK}","traceId":"trace_1"}`,
		],
		["token=synthetic-only", `token=${MASK}`],
		["secret: synthetic-only", `secret: ${MASK}`],
		[
			"API-key=synthetic-only&traceId=trace_1",
			`API-key=${MASK}&traceId=trace_1`,
		],
		["OPENAI_API_KEY=synthetic-only", `OPENAI_API_KEY=${MASK}`],
		["AWS_SECRET_ACCESS_KEY=synthetic-only", `AWS_SECRET_ACCESS_KEY=${MASK}`],
		["accessToken=synthetic-only", `accessToken=${MASK}`],
		["refresh_token='synthetic only'", `refresh_token='${MASK}'`],
		['clientSecret: "synthetic only"', `clientSecret: "${MASK}"`],
		[
			'{"apiKey":"synthetic\\"only","grantId":"grant_1"}',
			`{"apiKey":"${MASK}","grantId":"grant_1"}`,
		],
		[
			"leaseToken=synthetic-only, grantId=grant_1",
			`leaseToken=${MASK}, grantId=grant_1`,
		],
		["agentKey: synthetic-only", `agentKey: ${MASK}`],
		["ownerToken=synthetic-only", `ownerToken=${MASK}`],
		["consoleToken=synthetic-only", `consoleToken=${MASK}`],
		[
			"Authorization: Basic c3ludGhldGljOm9ubHk=",
			`Authorization: Basic ${MASK}`,
		],
		[
			"Proxy-Authorization: Basic synthetic-only",
			`Proxy-Authorization: Basic ${MASK}`,
		],
		[
			'{"Authorization":"Basic synthetic-only","traceId":"trace_1"}',
			`{"Authorization":"Basic ${MASK}","traceId":"trace_1"}`,
		],
		["Authorization: synthetic-only", `Authorization: ${MASK}`],
	])("masks sensitive headers and assignments: %s", (text, expected) => {
		expect(redact(text)).toBe(expected);
		expect(redact(expected)).toBe(expected);
	});

	test("keeps non-secret identifiers, time, budgets and normal prose", () => {
		const text = [
			"grantId=grant_1 traceId=trace_1 requestId=request_1 leaseId=lease_1",
			"ctx_live_demo1234 ctx_test_demo1234",
			"tokenBudget=12000 token_budget=12000 tokenCount=7 secretId=secret_1 apiKeyId=key_1",
			"expiresAt=1735689600000 version=2 id=13900000000abc",
			"monkey=banana tokenizer=ready secretariat=open",
			"Use a token for auth and bake a cookie. Send an API-key request.",
			"docs/foo@v1 2026-12-05 score=12345",
		].join("\n");
		expect(redact(text)).toBe(text);
		expect(redact("")).toBe("");
	});

	test("masks mixed logs without losing grant/trace IDs and is idempotent", () => {
		const text = [
			"grantId=grant_1 traceId=trace_1 email=synthetic@example.invalid phone=13900000000",
			"Authorization: Bearer ctx_agent_synthetic-only",
			"Cookie: sid=synthetic-only; pref=synthetic",
			'token="synthetic-only" lease=ctx_lease_synthetic-only traceId=trace_2',
		].join("\n");
		const result = redact(text);
		expect(result).not.toContain("synthetic-only");
		expect(result).not.toContain("synthetic@example.invalid");
		expect(result).not.toContain("13900000000");
		expect(result).toContain("grantId=grant_1 traceId=trace_1");
		expect(result).toContain("traceId=trace_2");
		expect(redact(result)).toBe(result);
	});
});
