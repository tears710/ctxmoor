import type { GrantMode, Scope } from "@ctxmoor/core";
import { useState } from "react";
import { mutate, useRpc, useWriter } from "./api";
import type { ActionDTO, RootContextSnapshot } from "./types";
import {
	Badge,
	Button,
	ConfirmButton,
	dateValue,
	Empty,
	Field,
	Input,
	localDate,
	Metadata,
	Notice,
	QueryState,
	ScopeEditor,
	ScopeList,
	Select,
	time,
	validateScopes,
} from "./ui";
export function ActionQueue({ data }: { data: RootContextSnapshot }) {
	const [selected, setSelected] = useState("");
	const [agentId, setAgentId] = useState("");
	const [ref, setRef] = useState("");
	const [mode, setMode] = useState<GrantMode>("deny");
	const [scopes, setScopes] = useState<Scope[]>([]);
	const [expiresAt, setExpiresAt] = useState(Date.now() + 1800000);
	const [reason, setReason] = useState("");
	const [editingId, setEditingId] = useState<string | null>(null);
	const detail = useRpc("actions.get", { id: selected }, !!selected);
	const writer = useWriter();
	const capability = data.capabilities.find(
		(item) => `${item.type}:${item.id}` === ref,
	);
	function edit(action: ActionDTO) {
		setEditingId(action.id);
		setAgentId(action.agentId);
		setScopes(action.scopes);
		setReason(action.reason ?? "");
		setMode(action.mode ?? "deny");
		setRef(
			action.capabilityType && action.capabilityId
				? `${action.capabilityType}:${action.capabilityId}`
				: "",
		);
		setExpiresAt(Date.now() + 1800000);
	}
	return (
		<div className="ctx-stack">
			<div className="ctx-table-wrap">
				<table className="ctx-table">
					<thead>
						<tr>
							<th>请求</th>
							<th>Agent</th>
							<th>风险 / 状态</th>
							<th>到期</th>
							<th>操作</th>
						</tr>
					</thead>
					<tbody>
						{data.actions.map((action) => (
							<tr key={action.id}>
								<td>
									<strong>{action.actionType}</strong>
									{action.target}
									<p className="ctx-muted">{action.id}</p>
								</td>
								<td>{action.agentId}</td>
								<td>
									<Badge>{action.riskLevel}</Badge>{" "}
									<Badge>{action.status}</Badge>
								</td>
								<td>{time(action.expiresAt)}</td>
								<td>
									<Button
										variant="ghost"
										size="sm"
										onClick={() => setSelected(action.id)}
									>
										详情 / 裁决
									</Button>
									<Button
										variant="ghost"
										size="sm"
										onClick={() => edit(action)}
									>
										编辑为新请求
									</Button>
								</td>
							</tr>
						))}
					</tbody>
				</table>
			</div>
			{!data.actions.length && <Empty />}
			{selected && (
				<QueryState pending={detail.isPending} error={detail.error}>
					{detail.data && (
						<div className="ctx-review">
							<h3>{detail.data.id}</h3>
							<Metadata
								value={{
									agentId: detail.data.agentId,
									actionType: detail.data.actionType,
									target: detail.data.target,
									payloadHash: detail.data.payloadHash,
									policyVersion: detail.data.policyVersion,
									riskLevel: detail.data.riskLevel,
									status: detail.data.status,
									expiresAt: detail.data.expiresAt,
									decidedBy: detail.data.decidedBy,
									decidedAt: detail.data.decidedAt,
									result: detail.data.result,
								}}
							/>
							<ScopeList scopes={detail.data.scopes} />
							<div className="ctx-inline">
								{(["approved", "rejected"] as const).map((decision) => (
									<ConfirmButton
										key={decision}
										label={decision === "approved" ? "批准" : "拒绝"}
										danger={decision === "rejected"}
										disabled={
											writer.pending ||
											!["requested", "awaiting_approval"].includes(
												detail.data!.status,
											)
										}
										diff={
											<Metadata
												value={{
													id: detail.data?.id,
													old: detail.data?.status,
													decision,
													expectedHash: detail.data?.payloadHash,
													note: "审批不代表调用成功",
												}}
											/>
										}
										onConfirm={() =>
											writer.run(() =>
												mutate("actions.decide", {
													id: selected,
													decision,
													expectedHash: detail.data!.payloadHash,
												}),
											)
										}
									/>
								))}
								<ConfirmButton
									label="撤销请求"
									danger
									disabled={
										writer.pending ||
										["revoked", "expired"].includes(detail.data.status)
									}
									diff={
										<Notice danger>
											{detail.data.id}：{detail.data.status} → revoked
										</Notice>
									}
									onConfirm={() =>
										writer.run(() => mutate("actions.revoke", { id: selected }))
									}
								/>
							</div>
						</div>
					)}
				</QueryState>
			)}
			<details open={editingId !== null}>
				<summary>
					{editingId
						? `新建替代请求（原请求 ${editingId} 保持不变）`
						: "新建授权申请"}
				</summary>
				<div className="ctx-stack">
					<div className="ctx-grid">
						<Field label="Agent">
							<Select
								label="申请 Agent"
								value={agentId}
								onChange={setAgentId}
								options={data.agents.map((agent) => ({
									value: agent.id,
									label: agent.name,
								}))}
							/>
						</Field>
						<Field label="能力">
							<Select
								label="申请能力"
								value={ref}
								onChange={setRef}
								options={data.capabilities.map((item) => ({
									value: `${item.type}:${item.id}`,
									label: `${item.name} · ${item.type}`,
								}))}
							/>
						</Field>
					</div>
					<Field label="申请模式">
						<Select
							label="申请模式"
							value={mode}
							onChange={(value) => setMode(value as GrantMode)}
							options={[
								{ value: "deny", label: "拒绝" },
								{ value: "readonly", label: "只读" },
								{ value: "draft", label: "草拟" },
								{ value: "allow", label: "允许所选动作" },
							]}
						/>
					</Field>
					<ScopeEditor value={scopes} onChange={setScopes} />
					<Field label="权限到期时间">
						<Input
							aria-label="申请到期时间"
							type="datetime-local"
							value={localDate(expiresAt)}
							onChange={(event) =>
								setExpiresAt(dateValue(event.target.value) ?? 0)
							}
						/>
					</Field>
					<Field label="理由">
						<Input
							aria-label="申请理由"
							value={reason}
							onChange={(event) => setReason(event.target.value)}
						/>
					</Field>
					<ConfirmButton
						label="提交新申请"
						disabled={writer.pending}
						diff={
							<Metadata
								value={{
									replaces: editingId,
									agentId,
									capabilityType: capability?.type,
									capabilityId: capability?.id,
									mode,
									scopes,
									expiresAt,
									reason,
								}}
							/>
						}
						onConfirm={() =>
							writer.run(async () => {
								validateScopes(scopes);
								if (!capability || !agentId)
									throw new Error("请选择 Agent 和能力");
								const action = await mutate("actions.create", {
									agentId,
									capabilityType: capability.type,
									capabilityId: capability.id,
									mode,
									scopes,
									expiresAt,
									...(reason ? { reason } : {}),
								});
								setSelected(action.id);
								setEditingId(null);
								return action;
							})
						}
					/>
				</div>
			</details>
			{writer.error && <Notice danger>{writer.error}</Notice>}
		</div>
	);
}
