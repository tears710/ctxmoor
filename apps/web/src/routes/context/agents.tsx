import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { mutate, useSnapshot, useWriter } from "@/features/context/api";
import { Registration } from "@/features/context/registration";
import {
	Badge,
	ConfirmButton,
	Empty,
	Notice,
	Page,
	Panel,
	QueryState,
	SecretOnce,
	time,
} from "@/features/context/ui";
export const Route = createFileRoute("/context/agents")({ component: Agents });
function Agents() {
	const snapshot = useSnapshot();
	const writer = useWriter();
	const [key, setKey] = useState<string | null>(null);
	return (
		<Page
			title="Agent 客户端"
			subtitle="Agent Key 与人类登录相互独立。暂停与回收会撤销运行能力，恢复不会复活旧租约。"
		>
			<QueryState pending={snapshot.isPending} error={snapshot.error}>
				<Panel title="已注册客户端">
					<div className="ctx-table-wrap">
						<table className="ctx-table">
							<thead>
								<tr>
									<th>Agent</th>
									<th>状态</th>
									<th>Key 掩码</th>
									<th>最近连接</th>
									<th>操作</th>
								</tr>
							</thead>
							<tbody>
								{snapshot.data?.agents.map((agent) => (
									<tr key={agent.id}>
										<td>
											<strong>{agent.name}</strong>
											{agent.kind} · {agent.version ?? "未提供版本"}
											<p className="ctx-muted">{agent.id}</p>
										</td>
										<td>
											<Badge>{agent.status}</Badge>
										</td>
										<td>
											{agent.hasKey
												? (agent.maskedKey ?? "已签发 · 不可回读")
												: "未签发"}
										</td>
										<td>{time(agent.lastSeenAt)}</td>
										<td>
											<div className="ctx-inline">
												<ConfirmButton
													label={agent.hasKey ? "重新签发 Key" : "签发 Key"}
													disabled={writer.pending || agent.status !== "active"}
													diff={
														<Notice>
															{agent.name}：
															{agent.hasKey
																? "旧 Key 及关联租约失效 → 新 Key"
																: "无 Key → 新 Key"}
															；明文只显示一次。
														</Notice>
													}
													onConfirm={() =>
														writer.run(async () => {
															const result = await mutate("agents.issueKey", {
																id: agent.id,
															});
															setKey(result.key);
															return result.agent;
														}, "Agent Key 已签发")
													}
												/>
												<ConfirmButton
													label={agent.status === "active" ? "暂停" : "恢复"}
													disabled={writer.pending}
													diff={
														<Notice>
															{agent.name}：{agent.status} →{" "}
															{agent.status === "active"
																? "paused（现有租约失效）"
																: "active（旧租约不会恢复）"}
														</Notice>
													}
													onConfirm={() =>
														writer.run(() =>
															mutate(
																agent.status === "active"
																	? "agents.pause"
																	: "agents.resume",
																{ id: agent.id },
															),
														)
													}
												/>
												<ConfirmButton
													label="回收 Key"
													danger
													disabled={writer.pending || !agent.hasKey}
													diff={
														<Notice danger>
															{agent.name}：Key → 已回收；关联租约失效。
														</Notice>
													}
													onConfirm={() =>
														writer.run(() =>
															mutate("agents.revokeKey", { id: agent.id }),
														)
													}
												/>
											</div>
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
					{!snapshot.data?.agents.length && <Empty />}
				</Panel>
			</QueryState>
			{writer.error && <Notice danger>{writer.error}</Notice>}
			<Panel title="注册新 Agent">
				<Registration initialType="agent" />
			</Panel>
			{key && (
				<SecretOnce
					title="Agent Key · 仅显示一次"
					value={key}
					onClose={() => setKey(null)}
				/>
			)}
		</Page>
	);
}
