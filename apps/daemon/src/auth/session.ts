export type AuthSession = {
	userId: string;
	sessionId: string;
	expiresAt: number;
};

export type SessionVerifier = (headers: Headers) => Promise<AuthSession | null>;
export type FetchLike = (
	input: string,
	init?: RequestInit,
) => Promise<Response>;
export type AuthErrorCode =
	| "AUTH_UNAVAILABLE"
	| "AUTH_REQUIRED"
	| "OWNER_REQUIRED";

export class AuthError extends Error {
	readonly code: AuthErrorCode;

	constructor(code: AuthErrorCode) {
		super(
			code === "AUTH_UNAVAILABLE"
				? "Authentication unavailable"
				: code === "OWNER_REQUIRED"
					? "Owner required"
					: "Authentication required",
		);
		this.name = "AuthError";
		this.code = code;
	}
}

function record(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function identifier(value: unknown): value is string {
	return (
		typeof value === "string" && value.length > 0 && value.trim() === value
	);
}

function expiration(value: unknown): number {
	if (
		typeof value !== "string" ||
		!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(
			value,
		)
	) {
		throw new AuthError("AUTH_REQUIRED");
	}
	const timestamp = Date.parse(value);
	const zone = /([+-])(\d{2}):(\d{2})$/.exec(value);
	const offset = zone
		? (Number(zone[2]) * 60 + Number(zone[3])) * (zone[1] === "+" ? 1 : -1)
		: 0;
	if (
		!Number.isFinite(timestamp) ||
		new Date(timestamp + offset * 60_000).toISOString().slice(0, 19) !==
			value.slice(0, 19)
	) {
		throw new AuthError("AUTH_REQUIRED");
	}
	return timestamp;
}

function sessionCookies(headers: Headers): string | null {
	const cookies = headers
		.get("cookie")
		?.split(";")
		.map((cookie) => cookie.trim())
		.filter((cookie) => {
			const separator = cookie.indexOf("=");
			return (
				separator > 0 &&
				/^(?:__Secure-)?better-auth\.session_token(?:\.\d+)?$/.test(
					cookie.slice(0, separator),
				) &&
				cookie.slice(separator + 1).trim().length > 0
			);
		});
	return cookies?.length ? cookies.join("; ") : null;
}

export function createSessionVerifier(
	authURL: string,
	options: { fetch?: FetchLike; now?: () => number; timeoutMs?: number } = {},
): SessionVerifier {
	let endpoint: string;
	try {
		const base = new URL(authURL);
		if (
			!["http:", "https:"].includes(base.protocol) ||
			base.username ||
			base.password ||
			(base.protocol === "http:" &&
				!["127.0.0.1", "localhost", "[::1]"].includes(base.hostname))
		) {
			throw new AuthError("AUTH_UNAVAILABLE");
		}
		endpoint = new URL("/api/auth/get-session?disableCookieCache=true", base)
			.href;
	} catch {
		throw new AuthError("AUTH_UNAVAILABLE");
	}
	const fetchSession = options.fetch ?? globalThis.fetch;
	const now = options.now ?? Date.now;
	const timeoutMs = options.timeoutMs ?? 5_000;
	if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > 30_000) {
		throw new AuthError("AUTH_UNAVAILABLE");
	}

	return async (headers) => {
		const cookie = sessionCookies(headers);
		if (!cookie) return null;
		const controller = new AbortController();
		let timer: ReturnType<typeof setTimeout> | undefined;
		try {
			return await Promise.race([
				(async (): Promise<AuthSession | null> => {
					const response = await fetchSession(endpoint, {
						method: "GET",
						headers: new Headers({ cookie }),
						redirect: "error",
						cache: "no-store",
						credentials: "omit",
						signal: controller.signal,
					});
					if (response.redirected) throw new AuthError("AUTH_UNAVAILABLE");
					if (response.status === 401) return null;
					if (response.status >= 400 && response.status < 500)
						throw new AuthError("AUTH_REQUIRED");
					if (response.status !== 200) throw new AuthError("AUTH_UNAVAILABLE");
					const body: unknown = await response.json();
					if (controller.signal.aborted)
						throw new AuthError("AUTH_UNAVAILABLE");
					if (body === null) return null;
					if (!record(body) || !record(body.user) || !record(body.session))
						throw new AuthError("AUTH_UNAVAILABLE");
					const { user, session } = body;
					if (
						!identifier(user.id) ||
						!identifier(session.id) ||
						!identifier(session.userId) ||
						session.userId !== user.id ||
						(user.banned !== undefined &&
							user.banned !== null &&
							user.banned !== false)
					) {
						throw new AuthError("AUTH_REQUIRED");
					}
					const expiresAt = expiration(session.expiresAt);
					const currentTime = now();
					if (!Number.isFinite(currentTime) || expiresAt <= currentTime)
						throw new AuthError("AUTH_REQUIRED");
					return { userId: user.id, sessionId: session.id, expiresAt };
				})(),
				new Promise<never>((_, reject) => {
					timer = setTimeout(() => {
						controller.abort();
						reject(new AuthError("AUTH_UNAVAILABLE"));
					}, timeoutMs);
				}),
			]);
		} catch (error) {
			throw new AuthError(
				error instanceof AuthError ? error.code : "AUTH_UNAVAILABLE",
			);
		} finally {
			clearTimeout(timer);
		}
	};
}
