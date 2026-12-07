import starlight from "@astrojs/starlight";
// @ts-check
import { defineConfig } from "astro/config";

// https://astro.build/config
export default defineConfig({
	integrations: [
		starlight({
			title: "Ctxmoor Docs",
			sidebar: [
				{
					label: "Start here",
					items: [
						{ label: "Installation", slug: "guides/installation" },
						{ label: "Concepts", slug: "guides/concepts" },
					],
				},
				{
					label: "Guides",
					items: [
						{ label: "Running the daemon", slug: "guides/daemon" },
						{
							label: "Billing and analytics (Polar / PostHog)",
							slug: "guides/billing-analytics",
						},
					],
				},
				{
					label: "Reference",
					items: [
						{ label: "MCP tools", slug: "reference/mcp-tools" },
						{ label: "Security model", slug: "reference/security" },
					],
				},
			],
		}),
	],
});
