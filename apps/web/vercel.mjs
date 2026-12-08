// Routing for the Vercel deployment. The auth and API origins come from the
// deployment environment, so the repository carries no personal domain. The
// build fails loudly rather than shipping rewrites that point nowhere.

const authOrigin = process.env.CTXMOOR_AUTH_ORIGIN ?? process.env.VITE_AUTH_URL;
const apiOrigin = process.env.CTXMOOR_API_ORIGIN ?? process.env.VITE_SERVER_URL;

if (!authOrigin || !apiOrigin) {
	throw new Error(
		"Set CTXMOOR_AUTH_ORIGIN and CTXMOOR_API_ORIGIN (or VITE_AUTH_URL / VITE_SERVER_URL) in the Vercel project environment.",
	);
}

const trim = (value) => value.replace(/\/$/, "");

export const config = {
	rewrites: [
		{
			source: "/api/auth/:path*",
			destination: `${trim(authOrigin)}/api/auth/:path*`,
		},
		{
			source: "/trpc/:path*",
			destination: `${trim(apiOrigin)}/trpc/:path*`,
		},
		{
			source: "/api/ai",
			destination: `${trim(apiOrigin)}/api/ai`,
		},
		{
			source: "/(.*)",
			destination: "/index.html",
		},
	],
};
