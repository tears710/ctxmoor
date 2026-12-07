import type { Dictionary } from "./zh-CN";

export const en: Dictionary = {
	app: {
		title: "ctxmoor · Trusted Context Console",
		description:
			"ctxmoor unifies agents, skills, MCP servers and local sources into an evidence-backed, scoped business ontology, and dispatches it to digital twins per scenario.",
	},
	common: {
		switchLanguage: "Switch language",
	},
	nav: {
		home: "Home",
		console: "Console",
		ontology: "Ontology",
		audit: "Audit",
	},
	userMenu: {
		signIn: "Sign In",
		myAccount: "My Account",
		connectedAccounts: "Connected accounts",
		sendFeedback: "Send feedback",
		adminConsole: "Admin console",
		signOut: "Sign Out",
	},
	login: {
		consoleSuffix: "Console",
		authUnreachable:
			"Identity service unreachable: make sure this machine can reach {host} (corporate networks may block it).",
		footerNote:
			"Authentication powered by Better Auth · Sign in to access the local daemon console",
	},
	auth: {
		signUp: {
			title: "Create your account",
			subtitle: "One workspace for auth, billing and AI.",
			name: "Name",
			email: "Email",
			password: "Password",
			submit: "Sign Up",
			submitting: "Submitting...",
			switchToSignIn: "Already have an account? Sign In",
			successToast: "Sign up successful",
			errors: {
				nameMin: "Name must be at least 2 characters",
				emailInvalid: "Invalid email address",
				passwordMin: "Password must be at least 8 characters",
			},
		},
		social: {
			continueWith: "Continue with {provider}",
			redirecting: "Redirecting…",
			orEmail: "or continue with email",
			unavailable: "{provider} sign in is not available",
			failed: "Social sign in failed",
		},
	},
	landing: {
		badge: "Open source · production ready",
		heroTitleLead: "Ship your next idea from ",
		heroTitleAccent: "one ctxmoor.",
		heroTitleTail: "",
		heroSubtitle:
			"A full-stack starter that already speaks auth, APIs, billing and AI. Keep the pieces you like, replace the rest, and stay in flow.",
		openDashboard: "Open dashboard",
		tryAiChat: "Try AI chat",
		liveWorkspace: "Live workspace",
		systemOverview: "System overview",
		online: "Online",
		apiHealth: "API health",
		checking: "Checking…",
		connected: "Connected",
		offline: "Offline",
		authProviders: "Auth providers",
		authProvidersValue: "Email · GitHub · Google",
		billing: "Billing",
		billingValue: "Polar checkout",
		terminal: "terminal",
		features: {
			authTitle: "Auth that fits",
			authDescription:
				"Email, GitHub and Google sign-in share one session model, with connected-account controls built in.",
			aiTitle: "AI-native surface",
			aiDescription:
				"A streaming chat workspace wired to your server, ready for tools, prompts and model experiments.",
			billingTitle: "Billing in one click",
			billingDescription:
				"Polar checkout and customer portal are already connected to the same auth identity.",
		},
	},
};
