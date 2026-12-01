export const runtime = "nodejs";

type RequestListener = Parameters<
	typeof import("node:http").createServer
>[0];

let handler: RequestListener;

try {
	const [{ handle }, { default: app }] = await Promise.all([
		import("@hono/node-server/vercel"),
		import("./index"),
	]);
	handler = handle(app);
} catch (error) {
	console.error("server boot failed", error);
	handler = (_request, response) => {
		response.statusCode = 500;
		response.setHeader("content-type", "text/plain; charset=utf-8");
		response.end(
			`server boot failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
		);
	};
}

export default handler;
