import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import assert from "node:assert/strict";
import type { Database } from "@ctxmoor/db";
import { createPolarCore } from "@polar-sh/sdk/2026-10";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import nodemailer from "nodemailer";
import { type AuthConfig, createAuth } from "./index";
import {
	ensurePolarCustomer,
	requireVerifiedBillingUser,
} from "./polar-customer";
import { createVerificationEmailSender } from "./verification-email";

const user = {
	id: "offline-user",
	email: "owner@example.test",
	name: "Owner",
	emailVerified: true,
	createdAt: new Date(),
	updatedAt: new Date(),
};
const config: AuthConfig = {
	BETTER_AUTH_SECRET: "offline-test-secret-not-a-real-key-123456789",
	BETTER_AUTH_URL: "http://localhost:3999",
	CORS_ORIGIN: "http://localhost:3999",
	POLAR_ACCESS_TOKEN: "offline-test-token",
	POLAR_PRODUCT_PRO_ID: "offline-product",
};
const smtp = {
	SMTP_HOST: "smtp.example.test",
	SMTP_PORT: 587,
	SMTP_USER: "offline-user",
	SMTP_PASS: "offline-password",
	SMTP_FROM: "auth@example.test",
};
const legacy = {
	id: "customer-1",
	email: user.email,
	type: "individual",
	external_id: null,
};

function polarFixture(items: Record<string, unknown>[] = []) {
	const client = createPolarCore({
		accessToken: "offline-test-token",
		environment: "sandbox",
	});
	let linked: Record<string, unknown> | null = null;
	const requests: {
		path: string;
		method: string;
		body: Record<string, unknown> | null;
	}[] = [];
	const send = spyOn(client, "sendRequest").mockImplementation(
		async ([url, init]) => {
			const parsed = new URL(url);
			const body = init.body ? JSON.parse(String(init.body)) : null;
			requests.push({
				path: parsed.pathname,
				method: init.method ?? "GET",
				body,
			});
			if (parsed.pathname.includes("/external/")) {
				return linked
					? Response.json(linked)
					: Response.json({ detail: "not found" }, { status: 404 });
			}
			if (init.method === "GET" && parsed.pathname === "/v1/customers/") {
				const page = Number(parsed.searchParams.get("page"));
				return Response.json({
					items: items.slice(page - 1, page),
					pagination: {
						max_page: Math.max(1, items.length),
						total_count: items.length,
					},
				});
			}
			if (init.method === "GET") return Response.json(items[0]);
			if (init.method === "POST" || init.method === "PATCH") {
				linked = { ...legacy, ...body };
				return Response.json(linked);
			}
			throw new Error("Unexpected offline Polar request");
		},
	);
	return {
		client,
		send,
		requests,
		setLinked: (value: Record<string, unknown>) => {
			linked = value;
		},
	};
}

async function memoryAuth(overrides: Partial<AuthConfig> = {}) {
	const configured = createAuth({ ...config, ...overrides }, {} as Database);
	await configured.$context;
	return betterAuth({
		...configured.options,
		database: memoryAdapter({
			user: [],
			session: [],
			account: [],
			verification: [],
		}),
		logger: { disabled: true },
		rateLimit: { enabled: false },
	});
}

async function signUp(auth: Awaited<ReturnType<typeof memoryAuth>>) {
	const result = await auth.api.signUpEmail({
		body: {
			email: user.email,
			name: user.name,
			password: "offline-password-123",
		},
		returnHeaders: true,
	});
	return result.headers
		.getSetCookie()
		.map((cookie) => cookie.split(";")[0])
		.join("; ");
}

afterEach(() => mock.restore());

describe("verified Polar customer ownership", () => {
	test("unverified and anonymous users never query or bind Polar", async () => {
		const fixture = polarFixture([legacy]);
		await ensurePolarCustomer(fixture.client, {
			...user,
			emailVerified: false,
		});
		await ensurePolarCustomer(fixture.client, { ...user, isAnonymous: true });
		expect(fixture.requests).toEqual([]);
	});

	test("creates a verified individual with the current user external ID, idempotently", async () => {
		const fixture = polarFixture();
		await ensurePolarCustomer(fixture.client, user);
		await ensurePolarCustomer(fixture.client, user);
		expect(
			fixture.requests.filter((request) => request.method === "POST"),
		).toEqual([
			{
				path: "/v1/customers/",
				method: "POST",
				body: {
					type: "individual",
					email: user.email,
					name: user.name,
					external_id: user.id,
				},
			},
		]);
	});

	test("only a verified owner may claim a legacy empty external ID", async () => {
		const fixture = polarFixture([legacy]);
		await ensurePolarCustomer(fixture.client, user);
		await ensurePolarCustomer(fixture.client, user);
		expect(
			fixture.requests.filter((request) => request.method === "PATCH"),
		).toEqual([
			{
				path: "/v1/customers/customer-1",
				method: "PATCH",
				body: { external_id: user.id },
			},
		]);
	});

	test("refuses a customer linked to another user without any write", async () => {
		const fixture = polarFixture([{ ...legacy, external_id: "another-user" }]);
		await expect(
			ensurePolarCustomer(fixture.client, user),
		).rejects.toMatchObject({ statusCode: 409 });
		expect(fixture.requests.every((request) => request.method === "GET")).toBe(
			true,
		);
	});

	test("checks all pages and refuses ambiguous matches", async () => {
		const fixture = polarFixture([legacy, { ...legacy, id: "customer-2" }]);
		await expect(
			ensurePolarCustomer(fixture.client, user),
		).rejects.toMatchObject({ statusCode: 409 });
		expect(
			fixture.requests.filter((request) => request.path === "/v1/customers/"),
		).toHaveLength(2);
		expect(fixture.requests.every((request) => request.method === "GET")).toBe(
			true,
		);
	});

	test("refuses team-only matches", async () => {
		const fixture = polarFixture([{ ...legacy, type: "team" }]);
		await expect(
			ensurePolarCustomer(fixture.client, user),
		).rejects.toMatchObject({ statusCode: 409 });
	});

	test("rechecks ownership before a legacy claim", async () => {
		const fixture = polarFixture([legacy]);
		const original = fixture.send.getMockImplementation();
		assert(original);
		fixture.send.mockImplementation(async (request, options) => {
			if (new URL(request[0]).pathname === "/v1/customers/customer-1") {
				return Response.json({ ...legacy, external_id: "other-owner" });
			}
			return original(request, options);
		});
		await expect(
			ensurePolarCustomer(fixture.client, user),
		).rejects.toMatchObject({ statusCode: 409 });
		expect(fixture.requests.some((request) => request.method === "PATCH")).toBe(
			false,
		);
	});

	test("canonical external ID is authoritative even after email changes", async () => {
		const fixture = polarFixture();
		fixture.setLinked({
			...legacy,
			external_id: user.id,
			email: "old@example.test",
		});
		await ensurePolarCustomer(fixture.client, user);
		expect(fixture.requests).toHaveLength(1);
	});

	test("recovers an already-successful create after a lost response", async () => {
		const fixture = polarFixture();
		const original = fixture.send.getMockImplementation();
		assert(original);
		fixture.send.mockImplementation(async (request, options) => {
			const response = await original(request, options);
			if (request[1].method === "POST")
				throw new Error("offline lost response");
			return response;
		});
		await ensurePolarCustomer(fixture.client, user);
	});
});

describe("Better Auth registration, verification hooks and billing guard", () => {
	test("password sign-up and sign-in remain available without verification or SMTP", async () => {
		const network = spyOn(globalThis, "fetch").mockRejectedValue(
			new Error("Network is forbidden in offline tests"),
		);
		const auth = await memoryAuth();
		await signUp(auth);
		const signedIn = await auth.api.signInEmail({
			body: { email: user.email, password: "offline-password-123" },
		});
		expect(signedIn.user.emailVerified).toBe(false);
		expect(network).not.toHaveBeenCalled();
	});

	test("unverified sessions receive 403 on every installed billing API before Polar", async () => {
		const network = spyOn(globalThis, "fetch").mockRejectedValue(
			new Error("Network is forbidden in offline tests"),
		);
		const auth = await memoryAuth();
		const cookie = await signUp(auth);
		for (const path of [
			"/checkout",
			"/customer/portal",
			"/customer/state",
			"/customer/benefits/list",
			"/customer/subscriptions/list",
			"/customer/orders/list",
			"/customer/meters/list",
		]) {
			const response = await auth.handler(
				new Request(`${config.BETTER_AUTH_URL}/api/auth${path}`, {
					method:
						path === "/checkout" || path === "/customer/portal"
							? "POST"
							: "GET",
					headers: {
						cookie,
						origin: config.CORS_ORIGIN,
						"content-type": "application/json",
					},
					...(path === "/checkout"
						? { body: JSON.stringify({ slug: "pro" }) }
						: {}),
				}),
			);
			expect(response.status).toBe(403);
			expect(await response.json()).toMatchObject({
				code: "EMAIL_NOT_VERIFIED",
			});
		}
		expect(network).not.toHaveBeenCalled();
	});

	test("missing and expired sessions cannot access billing", async () => {
		const auth = await memoryAuth();
		const response = await auth.handler(
			new Request(`${config.BETTER_AUTH_URL}/api/auth/customer/state`),
		);
		expect(response.status).toBe(401);
		const cookie = await signUp(auth);
		const context = await auth.$context;
		const session = await auth.api.getSession({
			headers: new Headers({ cookie }),
		});
		assert(session);
		await context.adapter.update({
			model: "session",
			where: [{ field: "id", value: session.session.id }],
			update: { expiresAt: new Date(0) },
		});
		const expired = await auth.handler(
			new Request(`${config.BETTER_AUTH_URL}/api/auth/customer/state`, {
				headers: { cookie },
			}),
		);
		expect(expired.status).toBe(401);
		expect(() => requireVerifiedBillingUser(null)).toThrow();
	});

	test("verified legacy sessions ensure a customer before billing", async () => {
		const fixture = polarFixture([legacy]);
		const network = spyOn(globalThis, "fetch").mockImplementation((async (
			input: string | URL | Request,
			init?: RequestInit,
		) => {
			const url = String(input);
			if (url.includes("/state")) return Response.json({ id: "customer-1" });
			return fixture.send([url, init ?? {}]);
		}) as typeof fetch);
		const auth = await memoryAuth();
		const cookie = await signUp(auth);
		const context = await auth.$context;
		const session = await auth.api.getSession({
			headers: new Headers({ cookie }),
		});
		assert(session);
		await context.internalAdapter.updateUser(session.user.id, {
			emailVerified: true,
		});
		const response = await auth.handler(
			new Request(`${config.BETTER_AUTH_URL}/api/auth/customer/state`, {
				headers: { cookie },
			}),
		);
		expect(response.status).toBe(200);
		expect(network).toHaveBeenCalled();
		expect(
			fixture.requests.find((request) => request.method === "PATCH")?.body,
		).toEqual({ external_id: session.user.id });
	});

	test("registration hook only provisions verified OAuth users; verification hook also provisions", async () => {
		const fixture = polarFixture();
		spyOn(globalThis, "fetch").mockImplementation((async (
			input: string | URL | Request,
			init?: RequestInit,
		) => fixture.send([String(input), init ?? {}])) as typeof fetch);
		const auth = createAuth(config, {} as Database);
		await auth.$context;
		const hook = auth.options.databaseHooks?.user?.create?.after;
		assert(hook);
		type HookContext = Parameters<typeof hook>[1];
		await hook({ ...user, emailVerified: false }, {
			path: "/callback/:id",
		} as HookContext);
		await hook(user, { path: "/sign-up/email" } as HookContext);
		await hook(user, null);
		expect(fixture.requests).toHaveLength(0);
		await hook(user, { path: "/callback/:id" } as HookContext);
		expect(fixture.requests.some((request) => request.method === "POST")).toBe(
			true,
		);
		const afterVerification =
			auth.options.emailVerification?.afterEmailVerification;
		assert(afterVerification);
		await afterVerification(user);
		expect(
			fixture.requests.filter((request) => request.method === "POST"),
		).toHaveLength(1);
	});

	test("verification endpoint awaits real sender callback and verified-email success provisions Polar", async () => {
		const fixture = polarFixture();
		spyOn(globalThis, "fetch").mockImplementation((async (
			input: string | URL | Request,
			init?: RequestInit,
		) => fixture.send([String(input), init ?? {}])) as typeof fetch);
		let release!: () => void;
		let started!: () => void;
		const waiting = new Promise<void>((resolve) => {
			release = resolve;
		});
		const sending = new Promise<void>((resolve) => {
			started = resolve;
		});
		let verificationURL = "";
		const sendMail = async (message: { text: string }) => {
			verificationURL = message.text.split("\n\n")[1] ?? "";
			started();
			await waiting;
			return { accepted: [user.email], rejected: [] };
		};
		spyOn(nodemailer, "createTransport").mockImplementation((() => ({
			sendMail,
		})) as unknown as typeof nodemailer.createTransport);
		const auth = await memoryAuth(smtp);
		const cookie = await signUp(auth);
		let complete = false;
		const response = auth
			.handler(
				new Request(
					`${config.BETTER_AUTH_URL}/api/auth/send-verification-email`,
					{
						method: "POST",
						headers: {
							cookie,
							origin: config.CORS_ORIGIN,
							"content-type": "application/json",
						},
						body: JSON.stringify({ email: user.email }),
					},
				),
			)
			.then((result) => {
				complete = true;
				return result;
			});
		await sending;
		expect(complete).toBe(false);
		expect(fixture.requests).toHaveLength(0);
		release();
		expect((await response).status).toBe(200);
		const verified = await auth.handler(new Request(verificationURL));
		expect(verified.status).toBe(302);
		expect(verified.headers.get("location")).toBe("/");
		const session = await auth.api.getSession({
			headers: new Headers({ cookie }),
		});
		assert(session);
		expect(session.user.emailVerified).toBe(true);
		expect(
			fixture.requests.find((request) => request.method === "POST")?.body,
		).toMatchObject({ external_id: session.user.id, email: user.email });
	});

	test("verification endpoint returns a visible failure if SMTP is absent", async () => {
		const auth = await memoryAuth({ POLAR_ACCESS_TOKEN: undefined });
		const cookie = await signUp(auth);
		const response = await auth.handler(
			new Request(
				`${config.BETTER_AUTH_URL}/api/auth/send-verification-email`,
				{
					method: "POST",
					headers: {
						cookie,
						origin: config.CORS_ORIGIN,
						"content-type": "application/json",
					},
					body: JSON.stringify({ email: user.email }),
				},
			),
		);
		expect(response.status).toBe(503);
		expect(await response.json()).toMatchObject({
			code: "SMTP_NOT_CONFIGURED",
		});
	});
});

describe("SMTP verification sender", () => {
	test("missing or invalid SMTP fails at send time, not construction", async () => {
		const factory = mock((_options: unknown) => ({
			sendMail: mock(async () => ({ accepted: [user.email], rejected: [] })),
		}));
		for (const env of [
			{},
			{ ...smtp, SMTP_PASS: undefined },
			{ ...smtp, SMTP_PORT: 0 },
			{ ...smtp, SMTP_PORT: 1.5 },
		]) {
			const send = createVerificationEmailSender(env, factory);
			await expect(
				send({ user, url: "https://example.test/verification" }),
			).rejects.toMatchObject({
				statusCode: 503,
				body: { code: "SMTP_NOT_CONFIGURED" },
			});
		}
		expect(factory).not.toHaveBeenCalled();
	});

	test("awaits SMTP acceptance and sends only a plain-text verification link with mandatory TLS", async () => {
		let accept!: () => void;
		const waiting = new Promise<void>((resolve) => {
			accept = resolve;
		});
		const sendMail = mock(async (_message: unknown) => {
			await waiting;
			return { accepted: [user.email], rejected: [] };
		});
		const factory = mock((_options: unknown) => ({ sendMail }));
		const send = createVerificationEmailSender(smtp, factory);
		let complete = false;
		const promise = send({
			user,
			url: "https://example.test/verify-email?token=offline-only",
		}).then(() => {
			complete = true;
		});
		await Promise.resolve();
		expect(complete).toBe(false);
		expect(factory.mock.calls[0]?.[0]).toMatchObject({
			secure: false,
			requireTLS: true,
			tls: { minVersion: "TLSv1.2", rejectUnauthorized: true },
			logger: false,
			debug: false,
		});
		expect(sendMail.mock.calls[0]?.[0]).toMatchObject({
			to: user.email,
			text: expect.stringContaining(
				"https://example.test/verify-email?token=offline-only",
			),
		});
		expect(sendMail.mock.calls[0]?.[0]).not.toHaveProperty("html");
		accept();
		await promise;
		expect(complete).toBe(true);
	});

	test("port 465 uses implicit TLS and transport failures expose no credentials or token", async () => {
		const factory = mock((_options: unknown) => ({
			sendMail: mock(async () => {
				throw new Error("offline-password token=offline-only");
			}),
		}));
		const send = createVerificationEmailSender(
			{ ...smtp, SMTP_PORT: 465 },
			factory,
		);
		await expect(
			send({ user, url: "https://example.test/verify" }),
		).rejects.toMatchObject({ body: { code: "SMTP_SEND_FAILED" } });
		expect(factory.mock.calls[0]?.[0]).toMatchObject({
			secure: true,
			tls: { rejectUnauthorized: true },
		});
	});

	test("SMTP recipient rejection is not reported as success", async () => {
		const send = createVerificationEmailSender(smtp, () => ({
			sendMail: async () => ({ accepted: [], rejected: [user.email] }),
		}));
		await expect(
			send({ user, url: "https://example.test/verify" }),
		).rejects.toMatchObject({ body: { code: "SMTP_SEND_FAILED" } });
	});
});
