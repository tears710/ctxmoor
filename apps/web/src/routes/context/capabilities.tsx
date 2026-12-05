import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { ActionQueue } from "@/features/context/action-queue";
import { mutate, useSnapshot, useWriter } from "@/features/context/api";
import { Credentials } from "@/features/context/credentials";
import { GrantEditor } from "@/features/context/grant-editor";
import { Registration } from "@/features/context/registration";
import {
	Badge,
	Button,
	ConfirmButton,
	Empty,
	Metadata,
	Notice,
	Page,
	Panel,
	QueryState,
	ScopeList,
	time,
} from "@/features/context/ui";
export const Route = createFileRoute("/context/capabilities")({
	component: Capabilities,
});
function Capabilities() {
	const snapshot = useSnapshot();
	const data = snapshot.data;
	const writer = useWriter();
	const [tab, setTab] = useState("registry");
	const [filter, setFilter] = useState("all");
	const [editId, setEditId] = useState("");
	return (
		<Page
			title="能力与授权"
			subtitle="登记、评测、Agent 矩阵、Broker 凭据与授权申请。默认拒绝，不以评测代替线上调用。"
		>
			<div className="ctx-inline" role="tablist" aria-label="能力管理">
				{[
					{ id: "registry", name: "能力注册与评测" },
					{ id: "matrix", name: "Agent 授权矩阵" },
					{ id: "credentials", name: "凭据绑定" },
					{ id: "actions", name: "申请队列" },
				].map((item) => (
					<Button
						key={item.id}
						variant={tab === item.id ? "default" : "ghost"}
						role="tab"
						aria-selected={tab === item.id}
						onClick={() => setTab(item.id)}
					>
						{item.name}
					</Button>
				))}
			</div>
			<div style={{ marginTop: 24 }}>
				<QueryState pending={snapshot.isPending} error={snapshot.error}>
					{data && (
						<>
							{tab === "registry" && (
								<>
									<Panel
										title="已登记能力"
										description="评测检查声明与权限不变量，不代表工具已在线或已调用。"
									>
										<div className="ctx-inline">
											{["all", "skill", "mcp", "credential"].map((type) => (
												<Button
													key={type}
													variant={filter === type ? "outline" : "ghost"}
													size="sm"
													onClick={() => setFilter(type)}
												>
													{type === "all" ? "全部" : type}
												</Button>
											))}
										</div>
										<div className="ctx-table-wrap">
											<table className="ctx-table">
												<thead>
													<tr>
														<th>能力 / 版本</th>
														<th>状态 / 评测</th>
														<th>权限声明</th>
														<th>操作</th>
													</tr>
												</thead>
												<tbody>
													{data.capabilities
														.filter(
															(item) =>
																filter === "all" || item.type === filter,
														)
														.map((item) => (
															<tr key={`${item.type}:${item.id}`}>
																<td>
																	<strong>{item.name}</strong>
																	{item.type} · v{item.version}
																	<p className="ctx-muted">{item.id}</p>
																</td>
																<td>
																	<Badge>{item.status}</Badge>{" "}
																	<Badge>{item.evalStatus ?? "凭据"}</Badge>
																	{item.evalReport && (
																		<details>
																			<summary>评测证据</summary>
																			<Metadata value={item.evalReport} />
																		</details>
																	)}
																</td>
																<td>
																	<ScopeList scopes={item.scopes} />
																</td>
																<td>
																	<div className="ctx-inline">
																		{item.type !== "credential" && (
																			<ConfirmButton
																				label="运行评测"
																				disabled={
																					writer.pending ||
																					item.status === "deprecated"
																				}
																				diff={
																					<Notice>
																						{item.name} v{item.version}：
																						{item.evalStatus} →
																						服务器评测结果；不自动授权。
																					</Notice>
																				}
																				onConfirm={() =>
																					writer.run(() =>
																						mutate("capabilities.evaluate", {
																							type: item.type as
																								| "skill"
																								| "mcp",
																							id: item.id,
																						}),
																					)
																				}
																			/>
																		)}
																		{item.type !== "credential" && (
																			<ConfirmButton
																				label="弃用"
																				danger
																				disabled={
																					writer.pending ||
																					item.status === "deprecated"
																				}
																				diff={
																					<Notice danger>
																						{item.name}：{item.status} →
																						deprecated；依赖调用将被拒绝。
																					</Notice>
																				}
																				onConfirm={() =>
																					writer.run(() =>
																						mutate("capabilities.deprecate", {
																							type: item.type,
																							id: item.id,
																						}),
																					)
																				}
																			/>
																		)}
																	</div>
																</td>
															</tr>
														))}
												</tbody>
											</table>
										</div>
										{!data.capabilities.length && <Empty />}
									</Panel>
									<Panel
										title="注册 Skill / MCP"
										description="结构化声明与工具列表；禁止自由 manifest、环境值和明文凭据。"
									>
										<Registration />
									</Panel>
								</>
							)}
							{tab === "matrix" && (
								<>
									<Panel
										title="Agent × Capability"
										description="单元格来自真实 grants.matrix；不存在或过期授权显示 deny。"
									>
										<div className="ctx-table-wrap">
											<table className="ctx-table">
												<thead>
													<tr>
														<th>Agent</th>
														{data.matrix.capabilities.map((item) => (
															<th key={`${item.type}:${item.id}`}>
																{item.name}
																<br />
																{item.type} · v{item.version}
															</th>
														))}
													</tr>
												</thead>
												<tbody>
													{data.matrix.agents.map((agent) => (
														<tr key={agent.id}>
															<td>
																<strong>{agent.name}</strong>
																{agent.status}
															</td>
															{data.matrix.capabilities.map((item) => {
																const cell = data.matrix.cells.find(
																	(entry) =>
																		entry.agentId === agent.id &&
																		entry.capabilityType === item.type &&
																		entry.capabilityId === item.id,
																);
																return (
																	<td key={`${item.type}:${item.id}`}>
																		<Badge>{cell?.mode ?? "deny"}</Badge>
																		{cell?.grantId && (
																			<>
																				<p className="ctx-muted">
																					v{cell.version} ·{" "}
																					{time(cell.expiresAt)}
																				</p>
																				<Button
																					variant="ghost"
																					size="sm"
																					onClick={() =>
																						setEditId(cell.grantId ?? "")
																					}
																				>
																					编辑授权
																				</Button>
																				<details>
																					<summary>范围</summary>
																					<ScopeList scopes={cell.scopes} />
																				</details>
																			</>
																		)}
																	</td>
																);
															})}
														</tr>
													))}
												</tbody>
											</table>
										</div>
										{!data.matrix.agents.length && (
											<Empty>先注册 Agent。</Empty>
										)}
									</Panel>
									<Panel title={editId ? `修改授权 ${editId}` : "新增授权"}>
										<Button
											variant="ghost"
											size="sm"
											onClick={() => setEditId("")}
										>
											清空编辑，新增授权
										</Button>
										<GrantEditor
											key={editId || "new"}
											agents={data.agents}
											capabilities={data.capabilities}
											initial={data.grants.find((grant) => grant.id === editId)}
											onSaved={() => setEditId("")}
										/>
									</Panel>
									<Panel title="授权记录">
										<div className="ctx-stack">
											{data.grants.map((grant) => (
												<div key={grant.id}>
													<div className="ctx-inline">
														<strong>{grant.id}</strong>
														<Badge>{grant.status}</Badge>
														<span>
															{grant.mode} · {time(grant.expiresAt)}
														</span>
														<ConfirmButton
															label="撤销授权"
															danger
															disabled={
																writer.pending || grant.status === "revoked"
															}
															diff={
																<Notice danger>
																	{grant.id} v{grant.version}：{grant.status} →
																	revoked；关联租约失效。
																</Notice>
															}
															onConfirm={() =>
																writer.run(() =>
																	mutate("grants.revoke", { id: grant.id }),
																)
															}
														/>
													</div>
													<ScopeList scopes={grant.scopes} />
												</div>
											))}
											{!data.grants.length && <Empty />}
										</div>
									</Panel>
								</>
							)}
							{tab === "credentials" && (
								<Panel title="Broker 凭据">
									<Credentials credentials={data.credentials} />
								</Panel>
							)}
							{tab === "actions" && (
								<Panel
									title="请求与裁决"
									description="编辑必须创建新请求；裁决绑定当前 payload hash。"
								>
									<ActionQueue data={data} />
								</Panel>
							)}
						</>
					)}
				</QueryState>
			</div>
			{writer.error && <Notice danger>{writer.error}</Notice>}
		</Page>
	);
}
