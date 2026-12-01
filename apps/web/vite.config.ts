import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import { varlockVitePlugin } from "@varlock/vite-integration";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
	server: {
		port: 3001,
		proxy: {
			"/pages": { target: "http://localhost:3000", changeOrigin: false },
			"/assets": { target: "http://localhost:3000", changeOrigin: false },
			"/data": { target: "http://localhost:3000", changeOrigin: false },
			"/bridge": { target: "http://localhost:3000", changeOrigin: false },
			"/media/video": { target: "http://localhost:3000", changeOrigin: false },
			"/access": { target: "http://localhost:3000", changeOrigin: false },
			"/logout": { target: "http://localhost:3000", changeOrigin: false },
			"/workbench": { target: "http://localhost:3000", changeOrigin: false },
		},
	},
	resolve: {
		tsconfigPaths: true,
	},
	plugins: [
		varlockVitePlugin({ ssrInjectMode: "auto-load" }),
		tailwindcss(),
		tanstackRouter({
			target: "react",
			autoCodeSplitting: true,
		}),
		react(),
	],
});
