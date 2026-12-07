import { cn } from "@ctxmoor/ui/lib/utils";
import * as React from "react";

import { useT } from "@/lib/i18n";

import { fetchDaemonSnapshot } from "./daemon-client";
import { fetchSnapshot, type MockState } from "./mock-client";
import type { ContextSnapshot } from "./mock-data";

/** Live daemon data by default; `?mock=<state>` keeps the design-review scenarios. */
export type SnapshotSource = "live" | MockState;

interface SnapshotSourceContextValue {
	source: SnapshotSource;
	setSource: (source: SnapshotSource) => void;
}

const SnapshotSourceContext =
	React.createContext<SnapshotSourceContextValue | null>(null);

const MOCK_STATES: MockState[] = ["ready", "loading", "empty", "error"];

function initialSource(): SnapshotSource {
	if (typeof window === "undefined") {
		return "live";
	}
	const value = new URLSearchParams(window.location.search).get("mock");
	return MOCK_STATES.find((state) => state === value) ?? "live";
}

export function MockStateProvider({
	children,
	initial,
}: {
	children: React.ReactNode;
	initial?: SnapshotSource;
}) {
	const [source, setSource] = React.useState<SnapshotSource>(
		() => initial ?? initialSource(),
	);
	const value = React.useMemo(() => ({ source, setSource }), [source]);
	return (
		<SnapshotSourceContext.Provider value={value}>
			{children}
		</SnapshotSourceContext.Provider>
	);
}

export function useSnapshotSource(): SnapshotSourceContextValue {
	const context = React.useContext(SnapshotSourceContext);
	if (!context) {
		throw new Error(
			"useSnapshotSource must be used inside <MockStateProvider>",
		);
	}
	return context;
}

/** Kept for call sites that only read the live/mock switcher. */
export function useMockState(): SnapshotSourceContextValue {
	return useSnapshotSource();
}

export type SnapshotStatus = "loading" | "error" | "ready";

interface SnapshotResult {
	status: SnapshotStatus;
	source: SnapshotSource;
	snapshot: ContextSnapshot | null;
	error: Error | null;
	retry: () => void;
}

/**
 * Fetches the daemon's console projection. The mock switcher stays available
 * for empty/error/loading design review, but the default path is real data.
 */
export function useSnapshot(): SnapshotResult {
	const t = useT();
	const { source } = useSnapshotSource();
	const [snapshot, setSnapshot] = React.useState<ContextSnapshot | null>(null);
	const [error, setError] = React.useState<Error | null>(null);
	const [attempt, setAttempt] = React.useState(0);

	// biome-ignore lint/correctness/useExhaustiveDependencies: reset the retry counter when the scenario changes
	React.useEffect(() => {
		setAttempt(0);
	}, [source]);

	React.useEffect(() => {
		if (source === "loading") {
			setSnapshot(null);
			setError(null);
			return;
		}

		let alive = true;
		setSnapshot(null);
		setError(null);

		const run = async () => {
			if (source === "error" && attempt === 0) {
				await new Promise((resolve) => setTimeout(resolve, 320));
				if (alive) {
					setError(new Error(t("console.mockState.loadError")));
				}
				return;
			}
			try {
				const data =
					source === "live"
						? await fetchDaemonSnapshot()
						: await fetchSnapshot(source === "empty" ? "empty" : "ready");
				if (alive) {
					setSnapshot(data);
				}
			} catch (cause) {
				if (alive) {
					setError(cause instanceof Error ? cause : new Error(String(cause)));
				}
			}
		};

		void run();
		return () => {
			alive = false;
		};
	}, [source, attempt, t]);

	const retry = React.useCallback(() => {
		setAttempt((value) => value + 1);
	}, []);

	return {
		status: error ? "error" : snapshot ? "ready" : "loading",
		source,
		snapshot,
		error,
		retry,
	};
}

const OPTIONS: Array<{
	value: SnapshotSource;
	labelKey:
		| "console.mockState.live"
		| "console.mockState.sample"
		| "console.mockState.loading"
		| "console.mockState.empty"
		| "console.mockState.error";
	dot: string;
}> = [
	{ value: "live", labelKey: "console.mockState.live", dot: "bg-emerald-400" },
	{ value: "ready", labelKey: "console.mockState.sample", dot: "bg-sky-400" },
	{
		value: "loading",
		labelKey: "console.mockState.loading",
		dot: "bg-cyan-400",
	},
	{ value: "empty", labelKey: "console.mockState.empty", dot: "bg-amber-400" },
	{ value: "error", labelKey: "console.mockState.error", dot: "bg-rose-400" },
];

export function MockStateSwitcher({ className }: { className?: string }) {
	const t = useT();
	const { source, setSource } = useSnapshotSource();
	return (
		<div className={cn("flex items-center gap-2", className)}>
			<span className="text-muted-foreground text-[11px]">
				{t("console.mockState.dataSource")}
			</span>
			<div className="border-border bg-muted flex gap-0.5 rounded-md border p-0.5">
				{OPTIONS.map((option) => {
					const active = source === option.value;
					return (
						<button
							key={option.value}
							type="button"
							onClick={() => setSource(option.value)}
							aria-pressed={active}
							className={cn(
								"inline-flex items-center gap-1.5 rounded px-2 py-0.5 text-[11px] transition-colors",
								active
									? "bg-background text-foreground font-medium shadow-[var(--surface-shadow)]"
									: "text-muted-foreground hover:text-foreground",
							)}
						>
							<span className={cn("size-1.5 rounded-full", option.dot)} />
							{t(option.labelKey)}
						</button>
					);
				})}
			</div>
		</div>
	);
}
