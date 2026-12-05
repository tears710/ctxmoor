import type { GrantMode, Scope } from "@ctxmoor/core";
import { useState } from "react";
import { mutate, query, useWriter } from "./api";
import type {
	AgentDTO,
	CapabilityRecord,
	GrantDiff,
	GrantDTO,
	GrantInput,
} from "./types";
import {
	Button,
	Check,
	dateValue,
	Field,
	Input,
	localDate,
	Metadata,
	Notice,
	ScopeEditor,
	ScopeList,
	Select,
	validateScopes,
} from "./ui";

export function GrantEditor({
	agents,
	capabilities,
	initial,
	onSaved,
}: {
	agents: AgentDTO[];
	capabilities: CapabilityRecord[];
	initial?: GrantDTO;
	onSaved?: (grant: GrantDTO) => void;
}) {
	const [agentId, setAgentId] = useState(initial?.agentId ?? "");
	const [ref, setRef] = useState(
		initial ? `${initial.capabilityType}:${initial.capabilityId}` : "",
	);
	const [mode, setMode] = useState<GrantMode>(initial?.mode ?? "deny");
	const [scopes, setScopes] = useState<Scope[]>(initial?.scopes ?? []);
	const [expiresAt, setExpiresAt] = useState(
		initial?.expiresAt ?? Date.now() + 1800000,
	);
	const [tools, setTools] = useState<string[]>(
		initial?.toolGrants
			.filter((tool) => tool.status === "active")
			.map((tool) => tool.toolName) ?? [],
	);
	const [toolScopes, setToolScopes] = useState<Record<string, Scope[]>>(
		Object.fromEntries(
			initial?.toolGrants.map((tool) => [tool.toolName, tool.scopes]) ?? [],
		),
	);
	const [plan, setPlan] = useState<{
		diff: GrantDiff;
		input: GrantInput;
	} | null>(null);
	const [confirmed, setConfirmed] = useState(false);
	const writer = useWriter();
	const capability = capabilities.find(
		(item) => `${item.type}:${item.id}` === ref,
	);
	function reset() {
		setPlan(null);
		setConfirmed(false);
	}
	const edit = (update: () => void) => {
		reset();
		update();
	};
	async function review() {
		await writer.run(async () => {
			if (!capability || !agentId || expiresAt <= Date.now())
				throw new Error("请选择 Agent、能力和未来权限到期时间");
			if (mode !== "deny") validateScopes(scopes);
			const input: GrantInput = {
				agentId,
				capabilityType: capability.type,
				capabilityId: capability.id,
				mode,
				scopes,
				expiresAt,
				toolGrants: tools.map((name) => ({
					serverId: capability.id,
					toolName: name,
					mode,
					scopes:
						mode === "deny"
							? (toolScopes[name] ?? [])
							: validateScopes(toolScopes[name] ?? []),
					expiresAt,
				})),
			};
			const diff = await query("grants.diff", input);
			setPlan({ input, diff });
			return diff;
		}, "");
	}
	return (
		<div className="ctx-stack">
			<div className="ctx-grid">
				<Field label="Agent">
					<Select
						label="授权 Agent"
						value={agentId}
						onChange={(value) => edit(() => setAgentId(value))}
						options={agents.map((agent) => ({
							value: agent.id,
							label: agent.name,
						}))}
					/>
				</Field>
				<Field label="能力">
					<Select
						label="授权能力"
						value={ref}
						onChange={(value) =>
							edit(() => {
								setRef(value);
								setTools([]);
								setToolScopes({});
								setScopes([]);
							})
						}
						options={capabilities.map((item) => ({
							value: `${item.type}:${item.id}`,
							label: `${item.name} · ${item.type} · ${item.evalStatus ?? item.status}`,
						}))}
					/>
				</Field>
			</div>
			{capability && (
				<div>
					<p className="ctx-muted">能力声明的权限上限（不会自动勾选）</p>
					<ScopeList scopes={capability.scopes} />
				</div>
			)}
			<div className="ctx-grid">
				<Field label="授权模式">
					<Select
						label="授权模式"
						value={mode}
						onChange={(value) => edit(() => setMode(value as GrantMode))}
						options={[
							{ value: "deny", label: "拒绝" },
							{ value: "readonly", label: "只读" },
							{ value: "draft", label: "草拟 / 申请" },
							{ value: "allow", label: "允许所选动作" },
						]}
					/>
				</Field>
				<Field label="权限到期时间（不同于数据窗口）">
					<Input
						aria-label="权限到期时间"
						type="datetime-local"
						value={localDate(expiresAt)}
						onChange={(event) =>
							edit(() => setExpiresAt(dateValue(event.target.value) ?? 0))
						}
					/>
				</Field>
			</div>
			<ScopeEditor
				value={scopes}
				onChange={(value) => edit(() => setScopes(value))}
			/>
			{capability?.type === "mcp" && (
				<div className="ctx-stack">
					<p>
						工具级授权：仅选中工具获得所填范围，服务器再次验证每个工具的上限。
					</p>
					{capability.tools.map((tool) => (
						<div key={tool.name}>
							<Check
								checked={tools.includes(tool.name)}
								onChange={(checked) =>
									edit(() =>
										setTools(
											checked
												? [...tools, tool.name]
												: tools.filter((name) => name !== tool.name),
										),
									)
								}
							>
								{tool.name}
							</Check>
							<ScopeList scopes={tool.scopes} />
							{tools.includes(tool.name) && (
								<ScopeEditor
									value={toolScopes[tool.name] ?? []}
									onChange={(value) =>
										edit(() =>
											setToolScopes({ ...toolScopes, [tool.name]: value }),
										)
									}
								/>
							)}
						</div>
					))}
				</div>
			)}
			{writer.error && <Notice danger>{writer.error}</Notice>}
			<Button
				variant="outline"
				disabled={writer.pending}
				onClick={() => void review()}
			>
				计算服务器授权 Diff
			</Button>
			{plan && (
				<div className="ctx-review">
					<h3>授权变更</h3>
					<Metadata
						value={{
							old: plan.diff.old,
							new: plan.diff.new,
							expansion: plan.diff.expansion,
						}}
					/>
					{plan.diff.requiresConfirmation && (
						<Check checked={confirmed} onChange={setConfirmed}>
							我确认上述权限扩大 / 续期 / 重新激活
						</Check>
					)}
					<Button
						disabled={
							writer.pending || (plan.diff.requiresConfirmation && !confirmed)
						}
						onClick={() =>
							void writer.run(async () => {
								const grant = await mutate("grants.upsert", {
									...plan.input,
									confirmExpansion: confirmed,
								});
								reset();
								onSaved?.(grant);
								return grant;
							})
						}
					>
						提交此 Diff
					</Button>
				</div>
			)}
		</div>
	);
}
