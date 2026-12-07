const users = Array.from({ length: 45 }, (_, index) => ({
	id: `review-${index + 1}`,
	name: `Review User ${index + 1}`,
	email: `review-${index + 1}@example.invalid`,
	emailVerified: true,
	role: index === 0 ? "admin" : "user",
	banned: false,
	createdAt: "2026-12-01T00:00:00.000Z",
	updatedAt: "2026-12-01T00:00:00.000Z",
}));
users[1]!.emailVerified = false;
let aiFails = true;
let mailFails = true;

function sessionFor(user: (typeof users)[number]) {
	return {
		user,
		session: {
			id: `session-${user.id}`,
			userId: user.id,
			token: `fixture-${user.id}`,
			expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
			createdAt: "2026-12-01T00:00:00.000Z",
			updatedAt: "2026-12-01T00:00:00.000Z",
		},
	};
}

const server = Bun.serve({
	hostname: "127.0.0.1",
	port: 3039,
	async fetch(request) {
		const url = new URL(request.url);
		const origin = request.headers.get("origin");
		const headers = new Headers();
		if (
			origin === "http://127.0.0.1:3011" ||
			origin === "http://localhost:3011"
		) {
			headers.set("Access-Control-Allow-Origin", origin);
			headers.set("Access-Control-Allow-Credentials", "true");
			headers.set("Access-Control-Allow-Headers", "content-type");
			headers.set("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
		}
		if (request.method === "OPTIONS")
			return new Response(null, { status: 204, headers });
		const json = (data: unknown, status = 200) =>
			Response.json(data, { status, headers });
		const userId = request.headers
			.get("cookie")
			?.match(/(?:^|;\s*)fixture_session=([^;]+)/)?.[1];
		const user = users.find((candidate) => candidate.id === userId);
		if (url.pathname === "/fixture") {
			const state = await request.json();
			if (typeof state.aiFails === "boolean") aiFails = state.aiFails;
			if (typeof state.mailFails === "boolean") mailFails = state.mailFails;
			if (user && typeof state.verified === "boolean")
				user.emailVerified = state.verified;
			return json({ ok: true });
		}
		if (url.pathname.endsWith("/get-session"))
			return json(user ? sessionFor(user) : null);
		if (url.pathname.endsWith("/sign-in/email")) {
			const { email } = await request.json();
			const account = users.find((candidate) => candidate.email === email);
			if (!account)
				return json(
					{ message: "Fixture account not found", code: "INVALID_CREDENTIALS" },
					401,
				);
			headers.set(
				"Set-Cookie",
				`fixture_session=${account.id}; HttpOnly; SameSite=Lax; Path=/`,
			);
			return json({ user: account, token: "fixture-only", redirect: false });
		}
		if (url.pathname.endsWith("/sign-out")) {
			headers.set(
				"Set-Cookie",
				"fixture_session=; Max-Age=0; HttpOnly; SameSite=Lax; Path=/",
			);
			return json({ success: true });
		}
		if (!user)
			return json(
				{ message: "Authentication required", code: "UNAUTHORIZED" },
				401,
			);
		if (url.pathname.endsWith("/admin/list-users")) {
			const offset = Number(url.searchParams.get("offset") ?? 0);
			const limit = Number(url.searchParams.get("limit") ?? 20);
			await new Promise((resolve) => setTimeout(resolve, offset ? 150 : 10));
			return json({
				users: users.slice(offset, offset + limit),
				total: users.length,
				limit,
				offset,
			});
		}
		if (url.pathname.endsWith("/list-accounts"))
			return json([
				{ id: "credential-a", accountId: user.id, providerId: "credential" },
			]);
		if (url.pathname.endsWith("/send-verification-email"))
			return mailFails
				? json(
						{
							message: "Verification email delivery is not configured",
							code: "MAIL_UNAVAILABLE",
						},
						503,
					)
				: json({ status: true });
		if (url.pathname.endsWith("/customer/state"))
			return json({
				active_subscriptions: [
					{
						id: "subscription-a",
						product_id: `plan-${user.id}`,
						status: "active",
					},
				],
			});
		if (
			url.pathname.endsWith("/checkout") ||
			url.pathname.endsWith("/customer/portal")
		)
			return json(
				{ message: "Fixture billing failure", code: "BILLING_UNAVAILABLE" },
				503,
			);
		if (url.pathname === "/api/ai") {
			if (aiFails)
				return json({ error: "Fixture AI service unavailable" }, 503);
			headers.set("Content-Type", "text/event-stream");
			headers.set("x-vercel-ai-ui-message-stream", "v1");
			const chunks = [
				{ type: "start", messageId: "answer-a" },
				{ type: "text-start", id: "text-a" },
				{
					type: "text-delta",
					id: "text-a",
					delta: "Fixture response received",
				},
				{ type: "text-end", id: "text-a" },
				{ type: "finish", finishReason: "stop" },
			];
			return new Response(
				`${chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("")}data: [DONE]\n\n`,
				{ headers },
			);
		}
		if (url.pathname.includes("/trpc/healthCheck"))
			return json([{ result: { data: "OK" } }]);
		return json({ message: "Fixture endpoint unavailable" }, 404);
	},
});
console.info(`UI smoke fixture listening on ${server.url}`);
