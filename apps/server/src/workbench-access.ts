import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

import type { Context, Env, Hono } from "hono";

import { auth } from "./services";

const require = createRequire(import.meta.url);
const access = require("@open-workbench/workbench/access") as {
	syncStatus: (home: string) => Record<string, unknown>;
};

const HOME = process.env.OW_HOME || path.join(os.homedir(), ".open-workbench");
const DEVICE_ID = "d_host0001";

async function sessionUser(headers: Headers) {
	try {
		const session = await auth.api.getSession({ headers });
		return session?.user ?? null;
	} catch {
		return null;
	}
}

function deviceView(user: { name?: string; email?: string }) {
	return {
		id: DEVICE_ID,
		name: user.name || user.email || "member",
		write: true,
		trusted: true,
		active: 1,
		lastSeenAt: new Date().toISOString(),
		lastIp: "127.0.0.1",
		userAgent: "open-workbench-server",
	};
}

function managedNote() {
	return {
		ok: false,
		note: "设备与口令由应用账号体系（Better Auth）管理，请在应用内操作",
	};
}

export function mountWorkbenchAccess<E extends Env>(app: Hono<E>) {
	app.get("/access/me", async (c) => {
		const user = await sessionUser(c.req.raw.headers);
		if (!user) return c.json({ ok: false, note: "未登录" }, 401);
		return c.json({
			ok: true,
			user: user.name || user.email,
			device: deviceView(user),
			write: true,
			trustDays: 30,
		});
	});

	app.get("/access/devices", async (c) => {
		const user = await sessionUser(c.req.raw.headers);
		if (!user) return c.json({ ok: false, note: "未登录" }, 401);
		return c.json({
			ok: true,
			user: user.name || user.email,
			canManage: false,
			devices: [{ ...deviceView(user), current: true }],
			current: DEVICE_ID,
		});
	});

	app.get("/access/sync", async (c) => {
		const user = await sessionUser(c.req.raw.headers);
		if (!user) return c.json({ ok: false, note: "未登录" }, 401);
		return c.json({ ok: true, ...access.syncStatus(HOME) });
	});

	app.post("/access/*", async (c) => {
		const user = await sessionUser(c.req.raw.headers);
		if (!user) return c.json({ ok: false, note: "未登录" }, 401);
		return c.json(managedNote(), 400);
	});

	app.post("/logout", async (c: Context) => {
		try {
			await auth.api.signOut({ headers: c.req.raw.headers });
		} catch {
			/* 会话已失效也视为退出成功 */
		}
		return c.json({ ok: true, redirect: "/login" });
	});
}
