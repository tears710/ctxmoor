import { readFile, realpath } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";

import type { Env, Hono } from "hono";

import { captureServerEvent } from "./analytics";
import { auth } from "./services";

const require = createRequire(import.meta.url);
const statics = require("@open-workbench/workbench/statics") as {
	lookup: (
		root: string,
		url: string,
		opts?: { denyPrefixes?: string[]; rootReal?: string },
	) => {
		ok: boolean;
		abs?: string;
		type?: string;
		code?: number;
		note?: string;
	};
};
const workbenchPkg = require.resolve("@open-workbench/workbench/package.json");
const ROOT = path.dirname(workbenchPkg);
const BRIDGE_PORTS = [8765, 8766, 8767, 8768, 8769];
const BRIDGE_BASE =
	process.env.OW_BRIDGE_URL ||
	`http://127.0.0.1:${process.env.OW_BRIDGE_PORT || BRIDGE_PORTS[0]}`;
const STRIP_REQ_HEADERS = [
	"authorization",
	"cookie",
	"origin",
	"referer",
	"connection",
	"keep-alive",
	"proxy-connection",
	"te",
	"trailer",
	"upgrade",
	"transfer-encoding",
	"host",
	"content-length",
	"accept-encoding",
];
const STRIP_RES_HEADERS = [
	"connection",
	"keep-alive",
	"transfer-encoding",
	"set-cookie",
	"content-encoding",
	"content-length",
];
const BASE_HEADERS = {
	"X-Content-Type-Options": "nosniff",
	"Referrer-Policy": "same-origin",
	"X-Robots-Tag": "noindex, nofollow",
	"X-Frame-Options": "DENY",
	"Cross-Origin-Resource-Policy": "same-origin",
};

let rootRealPromise: Promise<string> | null = null;
let denyPromise: Promise<string[]> | null = null;

function rootReal() {
	rootRealPromise ??= realpath(ROOT);
	return rootRealPromise;
}

function denyPrefixes() {
	denyPromise ??= (async () => {
		const home =
			process.env.OW_HOME ||
			path.join(process.env.HOME || "", ".open-workbench");
		const candidates = [
			home,
			path.join(ROOT, "tools"),
			path.join(ROOT, "config"),
			path.join(ROOT, "test"),
			path.join(ROOT, "docs"),
			path.join(ROOT, "skill"),
			path.join(ROOT, "scripts"),
			path.join(ROOT, "desktop"),
		];
		const out: string[] = [];
		for (const candidate of candidates) {
			try {
				out.push(await realpath(candidate));
			} catch {
				out.push(path.resolve(candidate));
			}
		}
		return out;
	})();
	return denyPromise;
}

async function sessionUser(headers: Headers) {
	try {
		const session = await auth.api.getSession({ headers });
		return session?.user ?? null;
	} catch {
		return null;
	}
}

function injectRemote(html: string, user: { name?: string; email?: string }) {
	if (html.includes("window.OW_REMOTE")) return html;
	const payload = {
		user: user.name || user.email || "member",
		device: {
			id: "host",
			name: "Open Workbench Server",
			write: true,
			trusted: true,
		},
	};
	const json = JSON.stringify(payload)
		.replace(/</g, "\\u003c")
		.replace(/>/g, "\\u003e")
		.replace(/&/g, "\\u0026");
	const inject = `<script>window.OW_REMOTE=1;window.OW_BRIDGE_BASE="/bridge";window.OW_ACCESS=${json};</script>`;
	return html.replace(/<head([^>]*)>/i, (match) => match + inject);
}

function loginRedirect(url: string) {
	const web = (process.env.CORS_ORIGIN || "http://localhost:3001").replace(
		/\/+$/,
		"",
	);
	return `${web}/login?next=${encodeURIComponent(url)}`;
}

function workbenchPageName(pathname: string) {
	const file = pathname.split("/").pop() || "index.html";
	return file.replace(/\.html$/i, "") || "index";
}

function originOk(request: Request) {
	const origin = request.headers.get("origin");
	if (origin == null || origin === "null") return true;
	try {
		const allowed = new Set([
			new URL(request.url).host.toLowerCase(),
			...String(process.env.CORS_ORIGIN || "")
				.split(",")
				.map((value) => value.trim())
				.filter(Boolean)
				.map((value) => new URL(value).host.toLowerCase()),
		]);
		return allowed.has(new URL(origin).host.toLowerCase());
	} catch {
		return false;
	}
}

function bridgeOffline(note: string) {
	return Response.json(
		{ ok: false, offline: true, note: `本地桥不可达：${note}` },
		{ status: 502, headers: BASE_HEADERS },
	);
}

async function proxyBridge(request: Request, upstreamPath: string) {
	const target = new URL(upstreamPath, BRIDGE_BASE);
	const headers = new Headers(request.headers);
	for (const key of STRIP_REQ_HEADERS) headers.delete(key);
	headers.set("host", target.host);
	headers.set("x-open-workbench", "1");
	const hasBody = request.method !== "GET" && request.method !== "HEAD";
	let upstream: Response;
	try {
		upstream = await fetch(target, {
			method: request.method,
			headers,
			body: hasBody ? request.body : undefined,
			duplex: hasBody ? "half" : undefined,
			redirect: "manual",
		});
	} catch (error) {
		return bridgeOffline(
			error instanceof Error ? error.message : String(error),
		);
	}
	const out = new Headers(upstream.headers);
	for (const key of STRIP_RES_HEADERS) out.delete(key);
	for (const [key, value] of Object.entries(BASE_HEADERS)) out.set(key, value);
	return new Response(upstream.body, { status: upstream.status, headers: out });
}

export function mountWorkbench<E extends Env>(app: Hono<E>) {
	app.get("/workbench", (c) => c.redirect("/pages/index.html"));
	app.get("/workbench/", (c) => c.redirect("/pages/index.html"));

	app.on(
		["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
		"/bridge/*",
		async (c) => {
			if (!originOk(c.req.raw)) {
				return c.json({ ok: false, note: "来源不合法" }, 403);
			}
			const user = await sessionUser(c.req.raw.headers);
			if (!user) {
				return c.json({ ok: false, note: "未登录：请先在应用内登录" }, 401);
			}
			const url = new URL(c.req.url);
			const upstreamPath = url.pathname.slice("/bridge".length) + url.search;
			return proxyBridge(c.req.raw, upstreamPath || "/");
		},
	);

	app.on(["GET", "HEAD"], "/media/video/*", async (c) => {
		const user = await sessionUser(c.req.raw.headers);
		if (!user) return c.text("未登录", 401);
		const url = new URL(c.req.url);
		return proxyBridge(c.req.raw, url.pathname + url.search);
	});

	app.on(["GET", "HEAD"], "/pages/*", async (c) => {
		const user = await sessionUser(c.req.raw.headers);
		if (!user) return c.redirect(loginRedirect(c.req.path));
		if (c.req.method === "GET" && c.req.path.endsWith(".html")) {
			captureServerEvent(user.id, "workbench_page_viewed", {
				path: c.req.path,
				page: workbenchPageName(c.req.path),
				surface: "workbench",
			});
		}
		return serveWorkbenchStatic(c.req.raw, c.req.path, user);
	});

	app.on(["GET", "HEAD"], "/assets/*", async (c) =>
		serveWorkbenchStatic(c.req.raw, c.req.path, null),
	);
	app.on(["GET", "HEAD"], "/data/*", async (c) =>
		serveWorkbenchStatic(c.req.raw, c.req.path, null),
	);
}

async function serveWorkbenchStatic(
	request: Request,
	pathname: string,
	user: { name?: string; email?: string } | null,
) {
	const hit = statics.lookup(ROOT, pathname, {
		denyPrefixes: await denyPrefixes(),
		rootReal: await rootReal(),
	});
	if (!hit.ok || !hit.abs || !hit.type) {
		return new Response(hit.note || "Not Found", {
			status: hit.code === 404 ? 404 : 403,
			headers: { ...BASE_HEADERS, "Content-Type": "text/plain; charset=utf-8" },
		});
	}
	let body: Buffer;
	try {
		body = await readFile(hit.abs);
	} catch {
		return new Response("Not Found", { status: 404, headers: BASE_HEADERS });
	}
	let type = hit.type;
	let payload: Buffer | string = body;
	if (/text\/html/i.test(type) && user) {
		payload = injectRemote(body.toString("utf8"), user);
		type = "text/html; charset=utf-8";
	}
	const headers = new Headers({
		...BASE_HEADERS,
		"Content-Type": type,
		"Cache-Control": /text\/html|javascript/i.test(type)
			? "no-store"
			: "private, max-age=300",
	});
	return new Response(request.method === "HEAD" ? null : payload, {
		status: 200,
		headers,
	});
}

export async function workbenchBridgeHealth() {
	try {
		const res = await fetch(new URL("/health", BRIDGE_BASE), {
			signal: AbortSignal.timeout(1500),
		});
		const json = (await res.json()) as Record<string, unknown>;
		return {
			online: json?.ok === true && json?.service === "open-workbench-bridge",
			base: BRIDGE_BASE,
			version: json?.version ?? null,
			rootHash: json?.rootHash ?? null,
		};
	} catch {
		return { online: false, base: BRIDGE_BASE, version: null, rootHash: null };
	}
}

export { BRIDGE_BASE as workbenchBridgeBase, ROOT as workbenchRoot };
