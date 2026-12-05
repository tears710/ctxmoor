import { describe, expect, test } from "bun:test";
import { AuthError, createSessionVerifier, type FetchLike } from "./session";

const NOW = Date.parse("2026-12-01T12:00:00.000Z");
const COOKIE = "better-auth.session_token=synthetic-session-cookie";
const headers = () => new Headers({ cookie: COOKIE });
const payload = () => ({
	user: { id: "human-1", banned: false, email: "synthetic@example.invalid" },
	session: {
		id: "session-1",
		userId: "human-1",
		expiresAt: "2026-12-01T13:00:00.000Z",
		token: "synthetic-upstream-secret",
	},
});
const verifierFor = (body: unknown, status = 200) =>
	createSessionVerifier("https://auth.invalid", {
		now: () => NOW,
		fetch: async () => Response.json(body, { status }),
	});

async function expectError(promise: Promise<unknown>, code: AuthError["code"]) {
	try {
		await promise;
		throw new Error("Expected authentication failure");
	} catch (error) {
		expect(error).toBeInstanceOf(AuthError);
		if (!(error instanceof AuthError)) throw error;
		expect(error.code).toBe(code);
		expect(Object.prototype.propertyIsEnumerable.call(error, "code")).toBe(
			true,
		);
		expect(`${error.message} ${JSON.stringify(error)}`).not.toContain(
			"synthetic",
		);
		expect(error.cause).toBeUndefined();
	}
}

const nonSessionHeaders: Record<string, string>[] = [
	{},
	{ authorization: "Bearer synthetic-agent-token" },
	{
		authorization: "Owner synthetic-owner-token",
		"x-owner-token": "synthetic-owner-token",
	},
	{ "x-agent-token": "synthetic-agent-token" },
	{ cookie: "" },
	{
		cookie:
			"business=synthetic-business; better-auth.session_data=synthetic-cache",
	},
	{ cookie: "better-auth.session_token= " },
];

describe("createSessionVerifier (fake fetch only)", () => {
	test.each(nonSessionHeaders)(
		"non-session headers never fetch or authenticate: %j",
		async (input) => {
			let calls = 0;
			const verify = createSessionVerifier("https://auth.invalid", {
				fetch: async () => {
					calls++;
					throw new Error("No fetch allowed");
				},
			});
			expect(await verify(new Headers(input))).toBeNull();
			expect(calls).toBe(0);
		},
	);

	test("fixed GET endpoint, no cache or redirects, only session cookies forwarded", async () => {
		let calls = 0;
		const fakeFetch: FetchLike = async (url, init) => {
			calls++;
			expect(url).toBe(
				"https://auth.invalid/api/auth/get-session?disableCookieCache=true",
			);
			expect(init?.method).toBe("GET");
			expect(init?.redirect).toBe("error");
			expect(init?.cache).toBe("no-store");
			expect(init?.credentials).toBe("omit");
			expect(init?.body).toBeUndefined();
			expect([...new Headers(init?.headers)]).toEqual([
				[
					"cookie",
					"__Secure-better-auth.session_token=synthetic-cookie; better-auth.session_token.0=synthetic-chunk",
				],
			]);
			expect(init?.signal?.aborted).toBe(false);
			return Response.json(payload(), {
				headers: { "set-cookie": "synthetic-upstream-cookie" },
			});
		};
		const verify = createSessionVerifier(
			"https://auth.invalid/ignored?target=elsewhere",
			{ fetch: fakeFetch, now: () => NOW },
		);
		const result = await verify(
			new Headers({
				cookie:
					"business=synthetic-business; __Secure-better-auth.session_token=synthetic-cookie; better-auth.session_data=synthetic-cache; better-auth.session_token.0=synthetic-chunk",
				authorization: "Bearer synthetic-agent-token",
				"x-owner-token": "synthetic-owner-token",
				"x-auth-url": "https://attacker.invalid",
				host: "attacker.invalid",
				origin: "https://attacker.invalid",
				"content-type": "application/json",
			}),
		);
		expect(result).toEqual({
			userId: "human-1",
			sessionId: "session-1",
			expiresAt: NOW + 3_600_000,
		});
		expect(Object.keys(result ?? {}).sort()).toEqual([
			"expiresAt",
			"sessionId",
			"userId",
		]);
		expect(JSON.stringify(result)).not.toContain("synthetic");
		expect(calls).toBe(1);
	});

	test("upstream null and 401 return null without exposing or parsing 401 body", async () => {
		expect(await verifierFor(null)(headers())).toBeNull();
		const verify = createSessionVerifier("https://auth.invalid", {
			fetch: async () =>
				new Response("synthetic-private-body", { status: 401 }),
		});
		expect(await verify(headers())).toBeNull();
	});

	test.each([403, 404, 429])(
		"upstream %i is an authentication failure",
		async (status) => {
			await expectError(
				verifierFor({ sensitive: "synthetic-body" }, status)(headers()),
				"AUTH_REQUIRED",
			);
		},
	);

	test.each([204, 301, 302, 307, 500, 502, 503])(
		"upstream %i fails closed",
		async (status) => {
			const verify = createSessionVerifier("https://auth.invalid", {
				fetch: async () =>
					new Response(status === 204 ? null : "synthetic-failure", {
						status,
						headers: {
							location: "https://attacker.invalid",
							"x-secret": "synthetic-header",
						},
					}),
			});
			await expectError(verify(headers()), "AUTH_UNAVAILABLE");
		},
	);

	test("even an unexpected followed redirect fails closed", async () => {
		const response = Response.json(payload());
		Object.defineProperty(response, "redirected", { value: true });
		await expectError(
			createSessionVerifier("https://auth.invalid", {
				fetch: async () => response,
				now: () => NOW,
			})(headers()),
			"AUTH_UNAVAILABLE",
		);
	});

	test.each(["synthetic-not-json", '{"synthetic-secret":', "undefined"])(
		"invalid JSON is sanitized: %s",
		async (body) => {
			await expectError(
				createSessionVerifier("https://auth.invalid", {
					fetch: async () => new Response(body),
				})(headers()),
				"AUTH_UNAVAILABLE",
			);
		},
	);

	test.each([
		{ body: [] },
		{ body: {} },
		{ body: "synthetic-json-string" },
		{ body: { user: null, session: {} } },
		{ body: { user: {}, session: [] } },
	])("invalid envelope fails closed: %j", async ({ body }) => {
		await expectError(verifierFor(body)(headers()), "AUTH_UNAVAILABLE");
	});

	test.each(["", " ", " human-1", 123, null])(
		"invalid user ID rejected: %j",
		async (id) => {
			const body = payload();
			await expectError(
				verifierFor({ ...body, user: { ...body.user, id } })(headers()),
				"AUTH_REQUIRED",
			);
		},
	);

	test.each(["", " ", " session-1", 123, null])(
		"invalid session ID rejected: %j",
		async (id) => {
			const body = payload();
			await expectError(
				verifierFor({ ...body, session: { ...body.session, id } })(headers()),
				"AUTH_REQUIRED",
			);
		},
	);

	test.each(["other-human", "", 123, null])(
		"session.userId must equal user.id: %j",
		async (userId) => {
			const body = payload();
			await expectError(
				verifierFor({ ...body, session: { ...body.session, userId } })(
					headers(),
				),
				"AUTH_REQUIRED",
			);
		},
	);

	test.each([true, "false", "true", 0, {}])(
		"banned or malformed ban flag rejected: %j",
		async (banned) => {
			const body = payload();
			await expectError(
				verifierFor({ ...body, user: { ...body.user, banned } })(headers()),
				"AUTH_REQUIRED",
			);
		},
	);

	test.each([false, null, undefined])(
		"unbanned users accepted: %j",
		async (banned) => {
			const body = payload();
			expect(
				await verifierFor({ ...body, user: { ...body.user, banned } })(
					headers(),
				),
			).not.toBeNull();
		},
	);

	test.each([
		"2026-12-01T12:00:00.000Z",
		"2026-12-01T11:59:59.999Z",
		"2026-02-30T13:00:00.000Z",
		"2026-12-01T25:00:00.000Z",
		"2026-12-01T13:00:00+99:00",
		"2026-12-01",
		"December 1, 2026 13:00 UTC",
		"2026-12-01T13:00:00",
		1234567890000,
		null,
	])("invalid or expired ISO expiration rejected: %j", async (expiresAt) => {
		const body = payload();
		await expectError(
			verifierFor({ ...body, session: { ...body.session, expiresAt } })(
				headers(),
			),
			"AUTH_REQUIRED",
		);
	});

	test.each([
		"2026-12-01T13:00:00Z",
		"2026-12-01T13:00:00.1Z",
		"2026-12-01T15:00:00+02:00",
		"2026-12-01T08:00:00-05:00",
		"2028-02-29T13:00:00.000Z",
	])("valid ISO expiration accepted: %s", async (expiresAt) => {
		const body = payload();
		expect(
			(
				await verifierFor({ ...body, session: { ...body.session, expiresAt } })(
					headers(),
				)
			)?.expiresAt,
		).toBe(Date.parse(expiresAt));
	});

	test("checks expiry after the fetch rather than trusting request-start time", async () => {
		let now = NOW;
		const verify = createSessionVerifier("https://auth.invalid", {
			now: () => now,
			fetch: async () => {
				now += 3_600_000;
				return Response.json(payload());
			},
		});
		await expectError(verify(headers()), "AUTH_REQUIRED");
	});

	test("network failure details never escape", async () => {
		await expectError(
			createSessionVerifier("https://auth.invalid", {
				fetch: async () => {
					throw new Error("synthetic-token synthetic-cookie synthetic-body");
				},
			})(headers()),
			"AUTH_UNAVAILABLE",
		);
	});

	test.each(["fetch", "json"])(
		"bounded timeout covers stalled %s even if fake ignores abort",
		async (phase) => {
			let signal: AbortSignal | null | undefined;
			const verify = createSessionVerifier("https://auth.invalid", {
				timeoutMs: 10,
				fetch: async (_, init) => {
					signal = init?.signal;
					if (phase === "fetch") return new Promise<Response>(() => {});
					const response = Response.json(payload());
					Object.defineProperty(response, "json", {
						value: () => new Promise<unknown>(() => {}),
					});
					return response;
				},
			});
			await expectError(verify(headers()), "AUTH_UNAVAILABLE");
			expect(signal?.aborted).toBe(true);
		},
	);

	test.each([
		"not-a-url",
		"file:///synthetic/path",
		"https://synthetic-user:synthetic-secret@auth.invalid",
		"http://auth.invalid",
	])("unsafe configured URL rejected: %s", (url) => {
		expect(() =>
			createSessionVerifier(url, {
				fetch: async () => {
					throw new Error("Never called");
				},
			}),
		).toThrow(AuthError);
	});

	test.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY, 30_001])(
		"timeout must be finite and bounded: %j",
		(timeoutMs) => {
			expect(() =>
				createSessionVerifier("https://auth.invalid", {
					timeoutMs,
					fetch: async () => {
						throw new Error("Never called");
					},
				}),
			).toThrow(AuthError);
		},
	);
});
