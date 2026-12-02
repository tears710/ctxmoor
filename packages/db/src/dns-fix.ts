import dns from "node:dns";
import https from "node:https";

const nativeLookup = dns.lookup.bind(dns) as typeof dns.lookup;

type LookupCallback = (
	err: NodeJS.ErrnoException | null,
	address: string | dns.LookupAddress[],
	family?: number,
) => void;

function resolveViaDoh(hostname: string): Promise<string[]> {
	return new Promise((resolve, reject) => {
		const request = https.get(
			`https://dns.alidns.com/resolve?name=${encodeURIComponent(hostname)}&type=A`,
			{ timeout: 5000 },
			(response) => {
				let body = "";
				response.on("data", (chunk) => {
					body += chunk;
				});
				response.on("end", () => {
					try {
						const parsed = JSON.parse(body) as {
							Status: number;
							Answer?: { type: number; data: string }[];
						};
						const addresses = (parsed.Answer ?? [])
							.filter((answer) => answer.type === 1)
							.map((answer) => answer.data);
						if (parsed.Status === 0 && addresses.length > 0) {
							resolve(addresses);
						} else {
							reject(new Error(`DoH lookup failed for ${hostname}`));
						}
					} catch (error) {
						reject(error);
					}
				});
			},
		);
		request.on("timeout", () =>
			request.destroy(new Error("DoH lookup timed out")),
		);
		request.on("error", reject);
	});
}

function needsDohFix(hostname: string): boolean {
	return /(^|\.)neon\.tech$/.test(hostname);
}

const neonAwareLookupImpl = (
	hostname: string,
	options: unknown,
	callback: unknown,
): void => {
	const cb = (
		typeof options === "function" ? options : callback
	) as LookupCallback;
	const opts = typeof options === "object" && options !== null ? options : {};
	if (!needsDohFix(hostname)) {
		nativeLookup(hostname, opts as dns.LookupOptions, cb as never);
		return;
	}
	resolveViaDoh(hostname)
		.then((addresses) => {
			if ((opts as { all?: boolean }).all) {
				cb(
					null,
					addresses.map((address) => ({ address, family: 4 })),
				);
			} else {
				cb(null, addresses[0] as string, 4);
			}
		})
		.catch((error) => cb(error as NodeJS.ErrnoException, ""));
};

const neonAwareLookup = Object.assign(neonAwareLookupImpl, {
	__promisify__: nativeLookup.__promisify__,
}) as unknown as typeof dns.lookup;

dns.setDefaultResultOrder("ipv4first");

export function installNeonDnsFix(): void {
	if ((dns.lookup as { __neonDnsFix?: boolean }).__neonDnsFix) return;
	const patched = Object.assign(neonAwareLookup, {
		__promisify__: nativeLookup.__promisify__,
	}) as typeof dns.lookup & { __neonDnsFix?: boolean };
	patched.__neonDnsFix = true;
	dns.lookup = patched;
}

export { neonAwareLookup as lookup };
