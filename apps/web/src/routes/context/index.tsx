import { createFileRoute, Link } from "@tanstack/react-router";
import { useSnapshot } from "@/features/context/api";
import {
	Badge,
	Empty,
	Page,
	Panel,
	QueryState,
	time,
} from "@/features/context/ui";
export const Route = createFileRoute("/context/")({ component: Dashboard });
function Dashboard() {
	const snapshot = useSnapshot();
	const data = snapshot.data;
	const pending =
		data?.actions.filter((action) =>
			["requested", "awaiting_approval", "editing"].includes(action.status),
		) ?? [];
	const blocked = data
		? [
				...data.agents
					.filter((agent) => agent.status === "paused" || !agent.hasKey)
					.map((agent) => ({
						id: agent.id,
						name: agent.name,
						reason:
							agent.status === "paused" ? "Agent 已暂停" : "尚未签发 Agent Key",
						to: "/context/agents" as const,
					})),
				...data.capabilities
					.filter(
						(capability) =>
							capability.type !== "credential" &&
							capability.evalStatus !== "passed",
					)
					.map((capability) => ({
						id: `${capability.type}:${capability.id}`,
						name: capability.name,
						reason: "能力未通过评测，不能获权",
						to: "/context/capabilities" as const,
					})),
				...data.credentials
					.filter(
						(credential) =>
							credential.status !== "active" ||
							(credential.rotationDueAt ?? 0) <= Date.now(),
					)
					.map((credential) => ({
						id: credential.id,
						name: credential.provider,
						reason: "凭据过期 / 撤销 / 待轮换",
						to: "/context/capabilities" as const,
					})),
				...data.actions
					.filter((action) =>
						["failed", "unknown", "rejected", "expired"].includes(
							action.status,
						),
					)
					.map((action) => ({
						id: action.id,
						name: action.actionType,
						reason: `请求状态：${action.status}`,
						to: "/context/capabilities" as const,
					})),
			]
		: [];
	return (
		<Page
			title="驾驶舱"
			subtitle="权限、调用和证据的真实只读投影。激活不是调用成功，引用不是执行。"
			actions={<Link to="/context/onboarding">继续首次激活 →</Link>}
		>
			<QueryState pending={snapshot.isPending} error={snapshot.error}>
				{data && (
					<>
						<div className="ctx-grid-3">
							<div className="ctx-stat">
								<span>有证据的任务</span>
								<strong>{data.stats.taskCount}</strong>
							</div>
							<div className="ctx-stat">
								<span>实际调用 / 调用任务</span>
								<strong>
									{data.stats.byKind.call}
									<small className="ctx-muted">
										{" "}
										/ {data.stats.tasksByKind.call}
									</small>
								</strong>
							</div>
							<div className="ctx-stat">
								<span>拒绝事件 / 待裁决</span>
								<strong>
									{data.stats.byKind.deny}
									<small className="ctx-muted"> / {pending.length}</small>
								</strong>
							</div>
						</div>
						<Panel
							title="激活链路"
							description="各阶段来自审计事件；不填充演示数据。"
						>
							<div className="ctx-grid-3">
								{(["load", "cite", "writeback"] as const).map((kind) => (
									<div className="ctx-stat" key={kind}>
										<span>
											{kind === "load"
												? "加载"
												: kind === "cite"
													? "引用"
													: "回写"}
										</span>
										<strong>{data.stats.byKind[kind]}</strong>
										<span>{data.stats.tasksByKind[kind]} 个任务</span>
									</div>
								))}
							</div>
						</Panel>
						<div className="ctx-grid">
							<Panel
								title="等待你的裁决"
								description="批准仅改变请求状态，不代表执行成功。"
							>
								{pending.length ? (
									<div className="ctx-stack">
										{pending.map((action) => (
											<div className="ctx-inline" key={action.id}>
												<strong>{action.actionType}</strong>
												<Badge>{action.riskLevel}</Badge>
												<span className="ctx-muted">
													{time(action.expiresAt)}
												</span>
												<Link to="/context/capabilities">查看申请 →</Link>
											</div>
										))}
									</div>
								) : (
									<Empty>没有待裁决请求。</Empty>
								)}
							</Panel>
							<Panel
								title="当前阻塞"
								description="基于真实能力、客户端和凭据状态。"
							>
								{blocked.length ? (
									<div className="ctx-stack">
										{blocked.map((item) => (
											<div key={item.id}>
												<strong>{item.name}</strong>
												<p className="ctx-muted">
													{item.reason} · <Link to={item.to}>处理 →</Link>
												</p>
											</div>
										))}
									</div>
								) : (
									<Empty>未发现上述阻塞；这不替代 Pack 服务器预览。</Empty>
								)}
							</Panel>
						</div>
						<Panel title="最近证据">
							<div className="ctx-table-wrap">
								<table className="ctx-table">
									<thead>
										<tr>
											<th>发生时间</th>
											<th>阶段 / 结果</th>
											<th>执行者</th>
											<th>Trace</th>
										</tr>
									</thead>
									<tbody>
										{data.audit.slice(0, 8).map((event) => (
											<tr key={event.id}>
												<td>{time(event.occurredAt)}</td>
												<td>
													{event.kind ?? "审计"} · {event.result}
												</td>
												<td>{event.actor}</td>
												<td>
													<Link
														to="/context/audit"
														search={{ traceId: event.traceId }}
													>
														{event.traceId}
													</Link>
												</td>
											</tr>
										))}
									</tbody>
								</table>
							</div>
							{!data.audit.length && <Empty />}
						</Panel>
					</>
				)}
			</QueryState>
		</Page>
	);
}
