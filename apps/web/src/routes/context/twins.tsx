import { Button } from "@ctxmoor/ui/components/button";
import { StatusPill } from "@ctxmoor/ui/components/status-pill";
import { createFileRoute } from "@tanstack/react-router";
import { Bot, Pause, Play, RefreshCw, Sparkles } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import {
	type AgentDto,
	createTwin,
	fetchAgents,
	fetchTwins,
	pauseTwin,
	type ResolvedTwin,
	resolveTwin,
	resumeTwin,
	type TwinDto,
} from "@/features/context/daemon-client";
import { useSnapshot } from "@/features/context/mock-state";
import {
	formatNumber,
	PageHeader,
	Panel,
	ScopeChip,
	ScreenEmpty,
	ScreenError,
	ScreenSkeleton,
} from "@/features/context/ui";

export const Route = createFileRoute("/context/twins")({
	component: TwinsScreen,
});

function splitList(value: string): string[] {
	return value
		.split(/[,\s]+/)
		.map((item) => item.trim())
		.filter(Boolean);
}

function TwinsScreen() {
	const { snapshot } = useSnapshot();
	const [twins, setTwins] = useState<TwinDto[] | null>(null);
	const [agents, setAgents] = useState<AgentDto[]>([]);
	const [error, setError] = useState<Error | null>(null);
	const [busy, setBusy] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);
	const [resolved, setResolved] = useState<Record<string, ResolvedTwin>>({});
	const [resolveAgent, setResolveAgent] = useState("");

	const [name, setName] = useState("");
	const [persona, setPersona] = useState("");
	const [packId, setPackId] = useState("");
	const [scopeText, setScopeText] = useState("");
	const [grantText, setGrantText] = useState("");

	const load = useCallback(async () => {
		try {
			const [nextTwins, nextAgents] = await Promise.all([
				fetchTwins(),
				fetchAgents().catch(() => []),
			]);
			setTwins(nextTwins);
			setAgents(nextAgents);
			setResolveAgent((current) => current || (nextAgents[0]?.id ?? ""));
			setError(null);
		} catch (cause) {
			setError(cause instanceof Error ? cause : new Error(String(cause)));
		}
	}, []);

	useEffect(() => {
		void load();
	}, [load]);

	const run = async (key: string, action: () => Promise<unknown>) => {
		setBusy(key);
		setActionError(null);
		try {
			await action();
			await load();
		} catch (cause) {
			setActionError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(null);
		}
	};

	const create = async () => {
		if (!name.trim() || !packId.trim()) {
			setActionError("分身需要名称与场景包。");
			return;
		}
		const scopes = splitList(scopeText);
		const grantIds = splitList(grantText);
		await run("create", async () => {
			await createTwin({
				name: name.trim(),
				persona: persona.trim() || undefined,
				packId: packId.trim(),
				scopes: scopes.length > 0 ? scopes : undefined,
				grantIds: grantIds.length > 0 ? grantIds : undefined,
			});
			setName("");
			setPersona("");
			setScopeText("");
			setGrantText("");
		});
	};

	const resolve = async (twin: TwinDto) => {
		if (!resolveAgent) {
			setActionError("先选择一个 Agent 再做解析试运行。");
			return;
		}
		setBusy(`resolve-${twin.id}`);
		setActionError(null);
		try {
			const result = await resolveTwin(twin.id, resolveAgent);
			setResolved((current) => ({ ...current, [twin.id]: result }));
		} catch (cause) {
			setActionError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(null);
		}
	};

	if (!twins && !error) {
		return <ScreenSkeleton stats={2} rows={2} />;
	}
	if (error) {
		return <ScreenError error={error} onRetry={() => void load()} />;
	}

	const list = twins ?? [];
	const packs = snapshot?.packs ?? [];
	const activePacks = packs.filter((pack) => pack.status === "active");

	return (
		<div className="space-y-6">
			<PageHeader
				eyebrow="L4 · 数字分身"
				title="场景上下文分发"
				description="一个分身是场景包上的命名人格：固定 grant 子集 + scope 上限。解析时再与实时授权取交集，Agent 拿走的是短期租约，而不是长期权限。"
				actions={
					<Button
						variant="outline"
						size="sm"
						disabled={busy !== null}
						onClick={() => void load()}
					>
						<RefreshCw className="size-3.5" />
						刷新
					</Button>
				}
			/>

			<Panel
				kicker="Create"
				title="新建数字分身"
				description="只能从场景包已有的 grant 中选子集；scope 会自动收窄到包上限，越界直接拒绝。"
				badge={
					<StatusPill tone={activePacks.length > 0 ? "violet" : "attention"}>
						{activePacks.length} 个可用场景包
					</StatusPill>
				}
			>
				<div className="grid gap-2.5 md:grid-cols-2">
					<input
						className="glass-row rounded-lg px-3 py-2 text-[12px]"
						placeholder="分身名称，例如 github-reviewer"
						value={name}
						onChange={(event) => setName(event.target.value)}
					/>
					<select
						className="glass-row rounded-lg px-3 py-2 text-[12px]"
						value={packId}
						onChange={(event) => setPackId(event.target.value)}
					>
						<option value="">选择场景包</option>
						{activePacks.map((pack) => (
							<option key={pack.id} value={pack.id}>
								{pack.task} · {pack.id}
							</option>
						))}
					</select>
					<input
						className="glass-row rounded-lg px-3 py-2 font-mono text-[11.5px]"
						placeholder="scope 上限，逗号分隔（可选）"
						value={scopeText}
						onChange={(event) => setScopeText(event.target.value)}
					/>
					<input
						className="glass-row rounded-lg px-3 py-2 font-mono text-[11.5px]"
						placeholder="grant id 子集，逗号分隔（留空=包内全部）"
						value={grantText}
						onChange={(event) => setGrantText(event.target.value)}
					/>
					<textarea
						className="glass-row h-16 rounded-lg px-3 py-2 text-[12px] md:col-span-2"
						placeholder="人格提示词，例如：只读审查 GitHub issue，不写入。"
						value={persona}
						onChange={(event) => setPersona(event.target.value)}
					/>
				</div>
				<div className="mt-3 flex flex-wrap items-center gap-2">
					<Button
						size="sm"
						disabled={busy !== null}
						onClick={() => void create()}
					>
						<Sparkles className="size-3.5" />
						{busy === "create" ? "创建中…" : "创建分身"}
					</Button>
					<select
						className="glass-row rounded-lg px-3 py-1.5 text-[11.5px]"
						value={resolveAgent}
						onChange={(event) => setResolveAgent(event.target.value)}
					>
						<option value="">解析试运行使用的 Agent</option>
						{agents.map((agent) => (
							<option key={agent.id} value={agent.id}>
								{agent.name} · {agent.kind}
							</option>
						))}
					</select>
				</div>
			</Panel>

			{list.length === 0 ? (
				<ScreenEmpty
					icon={<Bot />}
					title="还没有数字分身"
					description="先在上方为一个已激活的场景包创建分身；Agent 通过 MCP context.pack 的 twin 参数获取租约。"
				/>
			) : (
				<div className="grid gap-4 md:grid-cols-2">
					{list.map((twin) => {
						const resolution = resolved[twin.id];
						const paused = twin.status === "paused";
						return (
							<div key={twin.id} className="glass-card rounded-2xl p-4">
								<div className="flex items-start justify-between gap-2">
									<div className="min-w-0">
										<div className="font-heading truncate text-[13.5px] font-medium">
											{twin.name}
										</div>
										<div className="text-muted-foreground truncate font-mono text-[10.5px]">
											{twin.packId ?? "无场景包"}
										</div>
									</div>
									<StatusPill tone={paused ? "neutral" : "healthy"}>
										{paused ? "已暂停" : "在线"}
									</StatusPill>
								</div>

								<p className="text-muted-foreground mt-2 line-clamp-2 text-[11.5px] leading-relaxed">
									{twin.persona || "未设置人格提示词"}
								</p>

								<div className="mt-2 flex flex-wrap gap-1">
									{twin.scopes.length === 0 ? (
										<ScopeChip muted>跟随场景包</ScopeChip>
									) : (
										twin.scopes.map((scope) => (
											<ScopeChip key={scope} muted>
												{scope}
											</ScopeChip>
										))
									)}
								</div>

								{resolution ? (
									<div className="glass-row mt-3 space-y-1.5 rounded-xl p-3">
										<div className="text-muted-foreground text-[10px] tracking-[0.12em] uppercase">
											解析试运行
										</div>
										<div className="flex flex-wrap gap-1">
											{resolution.scopes.map((scope) => (
												<ScopeChip key={scope}>{scope}</ScopeChip>
											))}
										</div>
										<div className="text-muted-foreground text-[10.5px]">
											{resolution.capabilities.length} 个能力 · 估算{" "}
											{formatNumber(resolution.estimatedTokens)} /{" "}
											{formatNumber(resolution.tokenBudget)} tokens
										</div>
									</div>
								) : null}

								<div className="border-border/50 mt-3 flex items-center gap-1.5 border-t pt-2.5">
									<Button
										variant="outline"
										size="xs"
										disabled={busy !== null || !resolveAgent}
										onClick={() => void resolve(twin)}
									>
										{busy === `resolve-${twin.id}` ? "解析中…" : "解析试运行"}
									</Button>
									<Button
										variant="ghost"
										size="xs"
										disabled={busy !== null}
										onClick={() =>
											void run(`toggle-${twin.id}`, () =>
												paused ? resumeTwin(twin.id) : pauseTwin(twin.id),
											)
										}
									>
										{paused ? (
											<Play className="size-3" />
										) : (
											<Pause className="size-3" />
										)}
										{paused ? "恢复" : "暂停"}
									</Button>
									<span className="text-muted-foreground ml-auto text-[10px]">
										{twin.grantIds.length} 个 grant
									</span>
								</div>
							</div>
						);
					})}
				</div>
			)}

			{actionError ? (
				<p className="text-destructive text-sm">{actionError}</p>
			) : null}
		</div>
	);
}
