import { publicProcedure, router } from "../index";

const BRIDGE_PORTS = [8765, 8766, 8767, 8768, 8769];

function bridgeBase() {
	return (
		process.env.OW_BRIDGE_URL ||
		`http://127.0.0.1:${process.env.OW_BRIDGE_PORT || BRIDGE_PORTS[0]}`
	);
}

export const workbenchRouter = router({
	status: publicProcedure.query(async () => {
		const base = bridgeBase();
		try {
			const res = await fetch(new URL("/health", base), {
				signal: AbortSignal.timeout(1500),
			});
			const json = (await res.json()) as Record<string, unknown>;
			return {
				online: json?.ok === true && json?.service === "open-workbench-bridge",
				base,
				version: typeof json?.version === "number" ? json.version : null,
				rootHash: typeof json?.rootHash === "string" ? json.rootHash : null,
			};
		} catch {
			return { online: false, base, version: null, rootHash: null };
		}
	}),
});
