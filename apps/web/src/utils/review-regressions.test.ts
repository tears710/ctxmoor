/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { Chat } from "@ai-sdk/react";
import { QueryClient } from "@tanstack/react-query";
import { DefaultChatTransport } from "ai";
import ts from "typescript";

import { correctedAdminPage } from "./admin-pagination";
import { shouldSubmitPrompt } from "./ai-input";
import { assertAuthSuccess } from "./auth-result";
import {
	adminStatsQueryKey,
	adminUsersQueryKey,
	billingQueryKey,
	clearSessionQueries,
} from "./private-query-cache";
import { safeNext } from "./safe-next";

const origin = "https://app.example.com";
const source = (path: string) =>
	ts.createSourceFile(
		path,
		readFileSync(new URL(path, import.meta.url), "utf8"),
		ts.ScriptTarget.Latest,
		true,
		ts.ScriptKind.TSX,
	);

// Execute the actual route handler with offline dependencies, not a copied implementation.
function routeHandler(
	path: string,
	name: string,
	bindings: Record<string, unknown>,
) {
	const file = source(path);
	let implementation: string | undefined;
	function visit(node: ts.Node) {
		if (ts.isFunctionDeclaration(node) && node.name?.text === name) {
			implementation = node.getText(file);
		} else if (
			ts.isVariableDeclaration(node) &&
			node.name.getText(file) === name
		) {
			implementation = node.initializer?.getText(file);
		}
		ts.forEachChild(node, visit);
	}
	visit(file);
	if (!implementation) throw new Error(`Missing production handler: ${name}`);
	const javascript = ts.transpileModule(`return (${implementation});`, {
		compilerOptions: {
			target: ts.ScriptTarget.ESNext,
			module: ts.ModuleKind.ESNext,
		},
	}).outputText;
	return new Function(...Object.keys(bindings), javascript)(
		...Object.values(bindings),
	);
}

function deferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((done) => {
		resolve = done;
	});
	return { promise, resolve };
}

describe("safeNext", () => {
	test("preserves next and normalizes same-origin paths, queries and fragments", () => {
		expect(safeNext("/settings?tab=billing#verify", origin)).toBe(
			"/settings?tab=billing#verify",
		);
		expect(safeNext("/a/../dashboard?q=hello world#top", origin)).toBe(
			"/dashboard?q=hello%20world#top",
		);
		expect(safeNext("/%E6%88%91", origin)).toBe("/%E6%88%91");
		expect(safeNext("/你好", origin)).toBe("/%E4%BD%A0%E5%A5%BD");
		expect(safeNext("/", origin)).toBe("/");
	});

	test("rejects external, backslash, control and normalized protocol-relative targets", () => {
		for (const value of [
			undefined,
			"",
			"dashboard",
			"https://evil.test",
			`${origin}/settings`,
			"//evil.test",
			"/\\evil.test",
			"/a\\..\\evil",
			"/a/..//evil.test",
			"/a/%2e%2e//evil.test",
			"/\n/evil.test",
			"/\tsettings",
			"/\u0000",
			"/\u007f",
			"/\u0085",
			"/%0a",
			"/%0D",
			"/%00",
			"/%7f",
			"/%c2%85",
			"/%5cevil.test",
		]) {
			expect(safeNext(value, origin)).toBeNull();
		}
		expect(safeNext("/settings", "not an origin")).toBeNull();
	});
});

describe("private query cache", () => {
	test("isolates billing, users and stats by identity", () => {
		const client = new QueryClient();
		for (const key of [
			billingQueryKey,
			adminUsersQueryKey,
			adminStatsQueryKey,
		]) {
			client.setQueryData(key("alice"), { private: "alice" });
			expect(client.getQueryData(key("bob"))).toBeUndefined();
			expect(client.getQueryData(key(undefined))).toBeUndefined();
		}
		client.clear();
	});

	test("production admin queries and invalidations include the current identity", () => {
		const file = source("../routes/_auth/admin.tsx");
		const text = file.getText();
		expect(text).toContain("...adminUsersQueryKey(currentUserId)");
		expect(text).toContain("queryKey: adminStatsQueryKey(currentUserId)");
		expect(
			text.match(/queryKey: adminUsersQueryKey\(currentUserId\)/g),
		).toHaveLength(2);
		expect(
			text.match(/queryKey: adminStatsQueryKey\(currentUserId\)/g),
		).toHaveLength(3);
		expect(text).toContain("correctedAdminPage(page, PAGE_SIZE, usersQuery)");
	});

	test("cancels before clearing queries and mutations; late requests cannot refill", async () => {
		const client = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		client.setQueryData(adminStatsQueryKey("alice"), { total: 99 });
		client
			.getMutationCache()
			.build(client, { mutationKey: ["private-mutation"] });
		const request = deferred<{ private: string }>();
		const started = deferred<void>();
		const result = client
			.fetchQuery({
				queryKey: billingQueryKey("alice"),
				queryFn: () => {
					started.resolve();
					return request.promise;
				},
			})
			.catch(() => undefined);
		await started.promise;
		await clearSessionQueries(client);
		expect(client.getQueryCache().getAll()).toHaveLength(0);
		expect(client.getMutationCache().getAll()).toHaveLength(0);
		client.setQueryData(billingQueryKey("bob"), { private: "bob" });
		request.resolve({ private: "alice" });
		await result;
		await request.promise;
		expect(client.getQueryData(billingQueryKey("alice"))).toBeUndefined();
		expect(client.getQueryData(billingQueryKey("bob"))).toEqual({
			private: "bob",
		});
		client.clear();
	});

	test("cleanup waits for cancellation before dropping the cache", async () => {
		const client = new QueryClient();
		client.setQueryData(billingQueryKey("alice"), { private: "alice" });
		const cancellation = deferred<void>();
		client.cancelQueries = () => cancellation.promise;
		const cleanup = clearSessionQueries(client);
		expect(client.getQueryData(billingQueryKey("alice"))).toEqual({
			private: "alice",
		});
		cancellation.resolve();
		await cleanup;
		expect(client.getQueryCache().getAll()).toHaveLength(0);
	});

	test("successful sign-out waits for cleanup before navigating", async () => {
		const events: string[] = [];
		const cleanup = deferred<void>();
		const file = source("../components/user-menu.tsx");
		let success: ts.Node | undefined;
		function visit(node: ts.Node) {
			if (
				ts.isPropertyAssignment(node) &&
				node.name.getText(file) === "onSuccess"
			)
				success = node.initializer;
			ts.forEachChild(node, visit);
		}
		visit(file);
		if (!success) throw new Error("Missing sign-out success callback");
		const javascript = ts.transpileModule(
			`return (${success.getText(file)});`,
			{},
		).outputText;
		const callback = new Function(
			"clearSessionQueries",
			"queryClient",
			"captureAnalyticsEvent",
			"navigate",
			javascript,
		)(
			() => {
				events.push("cancel/clear");
				return cleanup.promise;
			},
			{},
			() => events.push("analytics"),
			() => events.push("navigate"),
		);
		const pending = callback();
		expect(events).toEqual(["cancel/clear"]);
		cleanup.resolve();
		await pending;
		expect(events).toEqual(["cancel/clear", "analytics", "navigate"]);
	});
});

describe("admin pagination and menu", () => {
	test("does not reset a newly requested page while loading, refetching or using placeholders", () => {
		const query = {
			isSuccess: false,
			isFetching: true,
			isPlaceholderData: false,
			data: undefined,
		};
		expect(correctedAdminPage(2, 20, query)).toBe(2);
		expect(
			correctedAdminPage(2, 20, {
				...query,
				isSuccess: true,
				data: { total: 0 },
			}),
		).toBe(2);
		expect(
			correctedAdminPage(2, 20, {
				...query,
				isSuccess: true,
				isFetching: false,
				isPlaceholderData: true,
				data: { total: 0 },
			}),
		).toBe(2);
		expect(
			correctedAdminPage(2, 20, {
				...query,
				isFetching: false,
				data: { total: 0 },
			}),
		).toBe(2);
		expect(
			correctedAdminPage(2, 20, {
				...query,
				isSuccess: true,
				isFetching: false,
			}),
		).toBe(2);
	});

	test("corrects only from a successful real result for the current page", () => {
		const query = {
			isSuccess: true,
			isFetching: false,
			isPlaceholderData: false,
			data: { total: 21 },
		};
		expect(correctedAdminPage(2, 20, query)).toBe(1);
		expect(correctedAdminPage(1, 20, query)).toBe(1);
		expect(correctedAdminPage(2, 20, { ...query, data: { total: 0 } })).toBe(0);
	});

	test("production GroupLabels and menu items have a Base UI Group ancestor", () => {
		for (const path of [
			"../routes/_auth/admin.tsx",
			"../components/user-menu.tsx",
		]) {
			const file = source(path);
			let labels = 0;
			function visit(node: ts.Node) {
				if (ts.isJsxOpeningElement(node)) {
					const tag = node.tagName.getText(file);
					if (tag === "DropdownMenuLabel" || tag === "DropdownMenuItem") {
						if (tag === "DropdownMenuLabel") labels++;
						let ancestor: ts.Node | undefined = node.parent.parent;
						while (
							ancestor &&
							!(
								ts.isJsxElement(ancestor) &&
								ancestor.openingElement.tagName.getText(file) ===
									"DropdownMenuGroup"
							)
						)
							ancestor = ancestor.parent;
						expect(ancestor).toBeDefined();
					}
				}
				ts.forEachChild(node, visit);
			}
			visit(file);
			expect(labels).toBeGreaterThan(0);
		}
	});
});

describe("billing and email verification results", () => {
	for (const [handler, successEvent, failureEvent] of [
		["handleCheckout", "checkout_started", "checkout_failed"],
		["handlePortal", "billing_portal_opened", "billing_portal_failed"],
	]) {
		for (const outcome of [
			"success",
			"returned-error",
			"thrown-error",
			"unverified",
		]) {
			test(`${handler}: ${outcome}`, async () => {
				const events: string[] = [];
				const pending: boolean[] = [];
				let calls = 0;
				const request = async () => {
					calls++;
					if (outcome === "thrown-error") throw new Error("offline failure");
					return {
						error:
							outcome === "returned-error"
								? { message: "offline failure" }
								: null,
					};
				};
				const run = routeHandler("../routes/_auth/billing.tsx", handler, {
					canAccessBilling: outcome !== "unverified",
					checkoutPending: false,
					portalPending: false,
					setCheckoutPending: (value: boolean) => pending.push(value),
					setPortalPending: (value: boolean) => pending.push(value),
					authClient: { checkout: request, customer: { portal: request } },
					assertAuthSuccess,
					captureAnalyticsEvent: (event: string) => events.push(event),
					toast: { error: (message: string) => events.push(message) },
				});
				await run();
				if (outcome === "unverified") {
					expect(calls).toBe(0);
					expect(events).toEqual([]);
					expect(pending).toEqual([]);
				} else {
					expect(calls).toBe(1);
					expect(pending).toEqual([true, false]);
					expect(events).toEqual(
						outcome === "success"
							? [successEvent]
							: [failureEvent, "offline failure"],
					);
				}
			});
		}
	}

	test("returned errors without messages use the action fallback", () => {
		expect(() => assertAuthSuccess({ error: {} }, "Checkout failed")).toThrow(
			"Checkout failed",
		);
	});

	test("resend uses the account email and same-origin settings callback and reports SMTP errors", async () => {
		for (const error of [null, { message: "SMTP is not configured" }]) {
			const notifications: string[] = [];
			const requests: unknown[] = [];
			const pending: boolean[] = [];
			const absoluteURL = routeHandler(
				"../routes/_auth/settings.tsx",
				"absoluteURL",
				{ window: { location: { origin } } },
			);
			const resend = routeHandler(
				"../routes/_auth/settings.tsx",
				"handleResendVerification",
				{
					session: {
						user: { email: "offline@example.com", emailVerified: false },
					},
					verificationPending: false,
					setVerificationPending: (value: boolean) => pending.push(value),
					absoluteURL,
					assertAuthSuccess,
					authClient: {
						sendVerificationEmail: async (request: unknown) => {
							requests.push(request);
							return { error };
						},
					},
					toast: {
						success: (message: string) => notifications.push(message),
						error: (message: string) => notifications.push(message),
					},
				},
			);
			await resend();
			expect(requests).toEqual([
				{ email: "offline@example.com", callbackURL: `${origin}/settings` },
			]);
			expect(pending).toEqual([true, false]);
			expect(notifications).toEqual([
				error ? error.message : "Verification email sent. Check your inbox.",
			]);
		}
	});

	test("billing production query and buttons are verification-gated and identity-keyed", () => {
		const file = source("../routes/_auth/billing.tsx");
		const text = file.getText();
		expect(text).toContain("session.user.emailVerified");
		expect(text).toContain("queryKey: billingQueryKey(session?.user.id)");
		expect(text).toContain("enabled: canAccessBilling");
		expect(text).toContain("disabled={checkoutPending || !canAccessBilling}");
		expect(text).toContain("disabled={portalPending || !canAccessBilling}");
	});
});

describe("AI input and installed SDK contract", () => {
	test("Enter submits, Shift+Enter and IME composition do not", () => {
		const event = {
			key: "Enter",
			shiftKey: false,
			nativeEvent: { isComposing: false, keyCode: 13 },
		};
		expect(shouldSubmitPrompt(event, false)).toBe(true);
		for (const [input, composing] of [
			[{ ...event, shiftKey: true }, false],
			[event, true],
			[{ ...event, nativeEvent: { isComposing: true, keyCode: 13 } }, false],
			[{ ...event, nativeEvent: { isComposing: false, keyCode: 229 } }, false],
			[{ ...event, key: "a" }, false],
		] as const) {
			expect(shouldSubmitPrompt(input, composing)).toBe(false);
		}
		const composing = { current: true };
		let submissions = 0;
		let prevented = 0;
		const keyDown = routeHandler("../routes/ai.tsx", "handlePromptKeyDown", {
			composing,
			shouldSubmitPrompt,
		});
		const keyboard = {
			...event,
			preventDefault: () => prevented++,
			currentTarget: { form: { requestSubmit: () => submissions++ } },
		};
		keyDown(keyboard);
		expect(submissions).toBe(0);
		expect(prevented).toBe(0);
		composing.current = false;
		keyDown(keyboard);
		expect(submissions).toBe(1);
		expect(prevented).toBe(1);
	});

	test("actual transport includes credentials; SDK exposes error, retry and clearError offline", async () => {
		const file = source("../routes/ai.tsx");
		let options: ts.Node | undefined;
		function visit(node: ts.Node) {
			if (
				ts.isNewExpression(node) &&
				node.expression.getText(file) === "DefaultChatTransport"
			)
				options = node.arguments?.[0];
			ts.forEachChild(node, visit);
		}
		visit(file);
		if (!options) throw new Error("Missing production chat transport");
		const config = new Function("ENV", `return (${options.getText(file)});`)({
			VITE_SERVER_URL: "http://offline.invalid/",
		});
		expect(config.api).toBe("http://offline.invalid/api/ai");
		expect(config.credentials).toBe("include");
		const requests: Array<{
			credentials?: RequestCredentials;
			trigger: string;
		}> = [];
		const errors: Error[] = [];
		const chat = new Chat({
			transport: new DefaultChatTransport({
				...config,
				fetch: async (_url, init) => {
					requests.push({
						credentials: init?.credentials,
						trigger: JSON.parse(String(init?.body)).trigger,
					});
					return new Response("Offline AI failure", { status: 503 });
				},
			}),
			onError: (error) => errors.push(error),
		});
		await chat.sendMessage({ text: "offline prompt" });
		expect(chat.status).toBe("error");
		expect(chat.error?.message).toContain("Offline AI failure");
		expect(chat.messages).toHaveLength(1);
		await chat.regenerate();
		expect(chat.status).toBe("error");
		expect(chat.messages).toHaveLength(1);
		expect(errors).toHaveLength(2);
		expect(requests).toEqual([
			{ credentials: "include", trigger: "submit-message" },
			{ credentials: "include", trigger: "regenerate-message" },
		]);
		chat.clearError();
		expect(chat.status).toBe("ready");
		expect(chat.error).toBeUndefined();
	});
});
