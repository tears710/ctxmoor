import type { Scope, ScopeAction } from "@ctxmoor/core";
import { useState } from "react";
import { mutate, useWriter } from "./api";
import type { PackInput, PackPreview, RootContextSnapshot } from "./types";
import {
	actionLabels,
	Button,
	Check,
	ConfirmButton,
	Field,
	Input,
	Metadata,
	Notice,
	ScopeEditor,
	ScopeList,
	scopeActions,
	validateScopes,
} from "./ui";
export function PreviewDetails({ preview }: { preview: PackPreview }) {
	return (
		<div className="ctx-stack">
			<Notice danger={!preview.allowed}>
				{preview.allowed
					? "服务器预览允许激活"
					: `预览阻塞：${preview.deniedReasons.join("、")}`}
			</Notice>
			<p className="ctx-muted">
				估算 {preview.estimatedTokens} / {preview.tokenBudget} tokens · 指纹{" "}
				<code>{preview.previewFingerprint}</code>
			</p>
			<ScopeList scopes={preview.effectiveScopes} />
			{preview.capabilities.map((item, index) => (
				<div key={`${item.type}:${item.id}:${index}`}>
					<strong>
						{item.type} / {item.id}
					</strong>
					<p className="ctx-muted">
						{item.allowed ? "允许" : "拒绝"} · {item.reasons.join("、")}
					</p>
					<ScopeList scopes={item.scopes} />
					{item.tools.map((tool) => (
						<div key={tool.name}>
							<p>
								{tool.name} · {tool.allowed ? "允许" : tool.reasons.join("、")}
							</p>
							<ScopeList scopes={tool.scopes} />
						</div>
					))}
				</div>
			))}
		</div>
	);
}
export function PackComposer({
	data,
	onActivated,
}: {
	data: RootContextSnapshot;
	onActivated?: (id: string) => void;
}) {
	const [task, setTask] = useState("");
	const [persona, setPersona] = useState("");
	const [scopes, setScopes] = useState<Scope[]>([]);
	const [refs, setRefs] = useState<string[]>([]);
	const [grantIds, setGrantIds] = useState<string[]>([]);
	const [allowedActions, setAllowedActions] = useState<ScopeAction[]>([]);
	const [ttlSeconds, setTtlSeconds] = useState(1800);
	const [tokenBudget, setTokenBudget] = useState(4096);
	const [preview, setPreview] = useState<PackPreview | null>(null);
	const writer = useWriter();
	const input: PackInput = {
		task,
		persona,
		scopes,
		capabilityRefs: data.capabilities
			.filter((item) => refs.includes(`${item.type}:${item.id}`))
			.map(({ type, id, version }) => ({ type, id, version })),
		grantIds,
		allowedActions,
		ttlSeconds,
		tokenBudget,
	};
	const edit = (fn: () => void) => {
		setPreview(null);
		fn();
	};
	return (
		<div className="ctx-stack">
			<Notice>
				更改任一输入会废弃旧预览。编辑已有 Pack 会创建新请求 /
				新包，不复用旧指纹。
			</Notice>
			<div className="ctx-grid">
				<Field label="任务">
					<textarea
						aria-label="Pack 任务"
						value={task}
						onChange={(event) => edit(() => setTask(event.target.value))}
					/>
				</Field>
				<Field label="人设 / 工作要求">
					<textarea
						aria-label="Pack 人设"
						value={persona}
						onChange={(event) => edit(() => setPersona(event.target.value))}
					/>
				</Field>
			</div>
			<ScopeEditor
				value={scopes}
				onChange={(value) => edit(() => setScopes(value))}
			/>
			<Field label="选择精确版本能力（不默认选中）">
				<div className="ctx-stack">
					{data.capabilities.map((item) => (
						<Check
							key={`${item.type}:${item.id}`}
							checked={refs.includes(`${item.type}:${item.id}`)}
							onChange={(checked) =>
								edit(() =>
									setRefs(
										checked
											? [...refs, `${item.type}:${item.id}`]
											: refs.filter((ref) => ref !== `${item.type}:${item.id}`),
									),
								)
							}
						>
							{item.name} · {item.type} · v{item.version}
						</Check>
					))}
				</div>
			</Field>
			<Field label="选择授权记录（请核对 Agent 和范围）">
				<div className="ctx-stack">
					{data.grants
						.filter((grant) => grant.status === "active")
						.map((grant) => (
							<div key={grant.id}>
								<Check
									checked={grantIds.includes(grant.id)}
									onChange={(checked) =>
										edit(() =>
											setGrantIds(
												checked
													? [...grantIds, grant.id]
													: grantIds.filter((id) => id !== grant.id),
											),
										)
									}
								>
									{data.agents.find((agent) => agent.id === grant.agentId)
										?.name ?? grant.agentId}{" "}
									/ {grant.capabilityType}:{grant.capabilityId} · {grant.mode}
								</Check>
								<ScopeList scopes={grant.scopes} />
							</div>
						))}
				</div>
			</Field>
			<Field label="包允许动作（不扩大授权上限）">
				<div className="ctx-inline">
					{scopeActions.map((action) => (
						<Check
							key={action}
							checked={allowedActions.includes(action)}
							onChange={(checked) =>
								edit(() =>
									setAllowedActions(
										checked
											? [...allowedActions, action]
											: allowedActions.filter((item) => item !== action),
									),
								)
							}
						>
							{actionLabels[action]}
						</Check>
					))}
				</div>
			</Field>
			<div className="ctx-grid">
				<Field label="Pack TTL（秒，1–86400）">
					<Input
						type="number"
						min={1}
						max={86400}
						aria-label="Pack TTL"
						value={ttlSeconds}
						onChange={(event) =>
							edit(() => setTtlSeconds(Number(event.target.value)))
						}
					/>
				</Field>
				<Field label="Token 预算">
					<Input
						aria-label="Token 预算"
						type="number"
						min={1}
						value={tokenBudget}
						onChange={(event) =>
							edit(() => setTokenBudget(Number(event.target.value)))
						}
					/>
				</Field>
			</div>
			{writer.error && <Notice danger>{writer.error}</Notice>}
			<ConfirmButton
				label="创建草稿并读取服务器预览"
				disabled={writer.pending}
				diff={
					<>
						<Notice>新增草稿；尚未激活。仅选中能力、授权与动作进入包。</Notice>
						<Metadata value={input} />
					</>
				}
				onConfirm={() =>
					writer.run(async () => {
						validateScopes(scopes);
						if (
							!task.trim() ||
							!persona.trim() ||
							!input.capabilityRefs.length ||
							!grantIds.length ||
							!allowedActions.length
						)
							throw new Error("请填写任务、人设，并选择能力、授权及动作");
						const pack = await mutate("packs.create", input);
						const result = await mutate("packs.preview", { id: pack.id });
						setPreview(result);
						return result;
					}, "草稿已创建，预览来自服务器")
				}
			/>
			{preview && (
				<div className="ctx-review">
					<h3>新包 {preview.pack.id}</h3>
					<PreviewDetails preview={preview} />
					<ConfirmButton
						label="按此预览指纹激活"
						disabled={writer.pending || !preview.allowed}
						diff={
							<>
								<p>草稿 → active；不会宣称已经调用。</p>
								<Metadata
									value={{
										id: preview.pack.id,
										expectedFingerprint: preview.previewFingerprint,
									}}
								/>
							</>
						}
						onConfirm={() =>
							writer.run(async () => {
								const pack = await mutate("packs.activate", {
									id: preview.pack.id,
									expectedFingerprint: preview.previewFingerprint,
								});
								setPreview(null);
								onActivated?.(pack.id);
								return pack;
							}, "包已激活；等待 Agent 实际调用证据")
						}
					/>
				</div>
			)}
		</div>
	);
}
