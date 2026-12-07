import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import { varlockVitePlugin } from "@varlock/vite-integration";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode }) => {
	const env = loadEnv(mode, process.cwd(), [
		"VITE_AUTH_URL",
		"VITE_CTXMOOR_DAEMON_URL",
		"CTXMOOR_DAEMON_AUTH_URL",
		"CTXMOOR_DAEMON_PROXY_URL",
	]);
	// The proxy runs server-side, so a containerised console needs a different
	// target than the loopback URL the browser is handed.
	const daemon =
		env.CTXMOOR_DAEMON_PROXY_URL ||
		env.VITE_CTXMOOR_DAEMON_URL ||
		"http://127.0.0.1:8787";
	const reactPath = new URL("../../node_modules/react", import.meta.url)
		.pathname;
	const reactDomPath = new URL("../../node_modules/react-dom", import.meta.url)
		.pathname;
	return {
		server: {
			port: 3001,
			proxy: {
				"/context-api": {
					target: daemon,
					changeOrigin: true,
					rewrite: (path) => path.replace(/^\/context-api/, ""),
				},
				"/api/auth": {
					target: daemon,
					changeOrigin: true,
					cookieDomainRewrite: "",
				},
			},
		},
		resolve: {
			tsconfigPaths: true,
			dedupe: ["react", "react-dom"],
			alias: {
				react: reactPath,
				"react-dom": reactDomPath,
			},
		},
		plugins: [
			varlockVitePlugin({ ssrInjectMode: "auto-load" }),
			tailwindcss(),
			tanstackRouter({ target: "react", autoCodeSplitting: true }),
			react(),
		],
	};
});
