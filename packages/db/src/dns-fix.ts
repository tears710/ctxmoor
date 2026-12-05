import dns from "node:dns";
import https from "node:https";

const nativeLookup = dns.lookup.bind(dns) as typeof dns.lookup;

type LookupCallback = (
	err: NodeJS.ErrnoException | null,
	address: string | dns.LookupAddress[],
	family?: number,
) => void;

function resolveViaDoh(hostname: string, family: 4 | 6): Promise<string[]> {
	const recordType = family === 6 ? "AAAA" : "A";
	const answerType = family === 6 ? 28 : 1;
	return new Promise((resolve, reject) => {
		const request = https.get(
			`https://dns.alidns.com/resolve?name=${encodeURIComponent(hostname)}&type=${recordType}`,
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
							.filter((answer) => answer.type === answerType)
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
	const opts: dns.LookupOptions =
		typeof options === "number"
			? { family: options }
			: typeof options === "object" && options !== null
				? options
				: {};
	if (!needsDohFix(hostname)) {
		if (typeof options === "function") {
			nativeLookup(hostname, cb as never);
		} else {
			nativeLookup(hostname, options as dns.LookupOptions, cb as never);
		}
		return;
	}
	const family = opts.family === 6 || opts.family === "IPv6" ? 6 : 4;
	resolveViaDoh(hostname, family)
		.then((addresses) => {
			if (opts.all) {
				cb(
					null,
					addresses.map((address) => ({ address, family })),
				);
			} else {
				cb(null, addresses[0] as string, family);
			}
		})
		.catch((error) => cb(error as NodeJS.ErrnoException, ""));
};

const neonAwareLookup = Object.assign(neonAwareLookupImpl, {
	__promisify__: nativeLookup.__promisify__,
}) as unknown as typeof dns.lookup;

export { neonAwareLookup as lookup };
