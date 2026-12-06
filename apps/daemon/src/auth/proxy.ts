import { DEFAULT_AUTH_TIMEOUT_MS } from "../daemon-env";
import type { OwnerAuthService } from "./owner";

export type AuthProxy = (request: Request) => Promise<Response>;

export function createAuthProxy(
	authURL: string,
	options: {
		fetch?: (input: string, init?: RequestInit) => Promise<Response>;
		timeoutMs?: number;
		ownerAuth?: OwnerAuthService;
		onSignOut?: (userId: string) => Promise<void> | void;
	} = {},
): AuthProxy {
	const base = new URL(authURL);
	if (
		!["http:", "https:"].includes(base.protocol) ||
		base.username ||
		base.password ||
		(base.protocol === "http:" &&
			!["localhost", "127.0.0.1", "[::1]"].includes(base.hostname))
	) {
		throw new Error("Invalid identity service endpoint");
	}
	const fetchIdentity = options.fetch ?? globalThis.fetch;
	const timeoutMs = options.timeoutMs ?? DEFAULT_AUTH_TIMEOUT_MS;
	return async (request) => {
		const url = new URL(request.url);
		if (
			!url.pathname.startsWith("/api/auth/") ||
			!["GET", "POST"].includes(request.method)
		) {
			return Response.json(
				{ error: "Unsupported authentication request" },
				{ status: 405 },
			);
		}
		if (
			url.pathname === "/api/auth/sign-out" &&
			request.method === "POST" &&
			options.ownerAuth &&
			options.onSignOut
		) {
			const session = await options.ownerAuth.resolveSession(request.headers);
			if (session && options.ownerAuth.status(session).isOwner) {
				await options.onSignOut(session.userId);
			}
		}
		const target = new URL(url.pathname + url.search, base);
		const headers = new Headers();
		for (const name of [
			"content-type",
			"accept",
			"cookie",
			"origin",
			"user-agent",
			"sec-fetch-site",
		]) {
			const value = request.headers.get(name);
			if (value !== null) headers.set(name, value);
		}
		let response: Response;
		try {
			response = await fetchIdentity(target.href, {
				method: request.method,
				headers,
				body:
					request.method === "POST" ? await request.arrayBuffer() : undefined,
				redirect: "manual",
				cache: "no-store",
				signal: AbortSignal.timeout(timeoutMs),
			});
		} catch {
			return Response.json(
				{ error: "Identity service unavailable" },
				{ status: 503 },
			);
		}
		const outgoing = new Headers();
		for (const name of ["content-type", "location", "cache-control"]) {
			const value = response.headers.get(name);
			if (value !== null) outgoing.set(name, value);
		}
		outgoing.set("cache-control", "no-store");
		for (const cookie of response.headers.getSetCookie()) {
			outgoing.append("set-cookie", cookie.replace(/;\s*Domain=[^;]*/gi, ""));
		}
		return new Response(response.body, {
			status: response.status,
			headers: outgoing,
		});
	};
}
