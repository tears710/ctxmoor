import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { mutate, query, useSnapshot, useWriter } from "@/features/context/api";
import { PackComposer, PreviewDetails } from "@/features/context/pack-composer";
import type { PackPreview } from "@/features/context/types";
import {
	Badge,
	Button,
	ConfirmButton,
	Empty,
	Field,
	Input,
	Metadata,
	Notice,
	Page,
	Panel,
	QueryState,
	ScopeList,
	SecretOnce,
	Select,
	time,
} from "@/features/context/ui";
export const Route = createFileRoute("/context/packs")({ component: Packs });
function Packs() {
	const snapshot = useSnapshot();
	const data = snapshot.data;
	const writer = useWriter();
	const [selected, setSelected] = useState("");
	const [agentId, setAgentId] = useState("");
	const [ttlSeconds, setTtlSeconds] = useState(1800);
	const [preview, setPreview] = useState<PackPreview | null>(null);
	const [leaseToken, setLeaseToken] = useState<string | null>(null);
	const pack = data?.packs.find((item) => item.id === selected);
	return (
		<Page
			title="Context Pack"
			subtitle="从任务范围到有效权限：服务器预览、指纹激活与短期运行租约。"
		>
			<QueryState pending={snapshot.isPending} error={snapshot.error}>
				{data && (
					<>
						<Panel title="包列表">
							<div className="ctx-table-wrap">
								<table className="ctx-table">
									<thead>
										<tr>
											<th>任务</th>
											<th>版本</th>
											<th>状态</th>
											<th>范围 / TTL</th>
											<th>操作</th>
										</tr>
									</thead>
									<tbody>
										{data.packs.map((item) => (
											<tr key={item.id}>
												<td>
													<strong>{item.task}</strong>
													<small>{item.id}</small>
												</td>
												<td>r{item.revision}</td>
												<td>
													<Badge>{item.status}</Badge>
												</td>
												<td>
													{item.scopes.length} 范围 · {item.ttlSeconds}s
												</td>
												<td>
													<Button
														variant="ghost"
														size="sm"
														onClick={() => {
															setSelected(item.id);
															setPreview(null);
															setAgentId("");
														}}
													>
														详情
													</Button>
												</td>
											</tr>
										))}
									</tbody>
								</table>
							</div>
							{!data.packs.length && <Empty />}
						</Panel>
						{pack && (
							<Panel title={`包详情 · ${pack.id}`}>
								<div className="ctx-stack">
									<p>{pack.persona}</p>
									<ScopeList scopes={pack.scopes} />
									<Metadata
										value={{
											revision: pack.revision,
											taskId: pack.taskId,
											capabilityRefs: pack.capabilityRefs,
											grantIds: pack.grantIds,
											policy: pack.policy,
											status: pack.status,
										}}
									/>
									<Button
										variant="outline"
										disabled={writer.pending}
										onClick={() =>
											void writer.run(async () => {
												const current = await query("packs.get", {
													id: pack.id,
												});
												const result = await mutate("packs.preview", {
													id: current.id,
												});
												setPreview(result);
												return result;
											}, "")
										}
									>
										重新读取并预览
									</Button>
									{preview?.pack.id === pack.id && (
										<>
											<PreviewDetails preview={preview} />
											<ConfirmButton
												label="激活所选预览"
												disabled={
													writer.pending ||
													!preview.allowed ||
													!["draft", "preview"].includes(pack.status)
												}
												diff={
													<Metadata
														value={{
															id: pack.id,
															old: pack.status,
															new: "active",
															expectedFingerprint: preview.previewFingerprint,
														}}
													/>
												}
												onConfirm={() =>
													writer.run(async () => {
														const result = await mutate("packs.activate", {
															id: pack.id,
															expectedFingerprint: preview.previewFingerprint,
														});
														setPreview(null);
														return result;
													})
												}
											/>
										</>
									)}
									<ConfirmButton
										label="撤销包"
										danger
										disabled={writer.pending || pack.status === "revoked"}
										diff={
											<Notice danger>
												{pack.id}：{pack.status} → revoked；关联租约会失效。
											</Notice>
										}
										onConfirm={() =>
											writer.run(async () => {
												const result = await mutate("packs.revoke", {
													id: pack.id,
												});
												setPreview(null);
												return result;
											})
										}
									/>
									<div className="ctx-grid">
										<Field label="租约 Agent">
											<Select
												label="租约 Agent"
												value={agentId}
												onChange={setAgentId}
												options={data.agents.map((agent) => ({
													value: agent.id,
													label: `${agent.name} · ${agent.status}`,
												}))}
											/>
										</Field>
										<Field label="租约 TTL（秒）">
											<Input
												aria-label="租约 TTL"
												type="number"
												min={1}
												max={86400}
												value={ttlSeconds}
												onChange={(event) =>
													setTtlSeconds(Number(event.target.value))
												}
											/>
										</Field>
									</div>
									<ConfirmButton
										label="签发运行租约"
										disabled={
											writer.pending || !agentId || pack.status !== "active"
										}
										diff={
											<Metadata
												value={{
													packId: pack.id,
													agentId,
													ttlSeconds,
													change: "新增短期租约，不代表调用",
												}}
											/>
										}
										onConfirm={() =>
											writer.run(async () => {
												const issued = await mutate("leases.issue", {
													packId: pack.id,
													agentId,
													ttlSeconds,
												});
												setLeaseToken(issued.token);
												return issued.lease;
											})
										}
									/>
								</div>
							</Panel>
						)}
						<Panel
							title="运行租约"
							description="签发不等于使用；usedAt 来自服务器实际调用。"
						>
							<div className="ctx-table-wrap">
								<table className="ctx-table">
									<thead>
										<tr>
											<th>ID / Agent / Pack</th>
											<th>状态</th>
											<th>到期 / 使用</th>
											<th>权限</th>
											<th>操作</th>
										</tr>
									</thead>
									<tbody>
										{data.leases.map((lease) => (
											<tr key={lease.id}>
												<td>
													<strong>{lease.id}</strong>
													{lease.agentId}
													<br />
													{lease.packId}
												</td>
												<td>
													<Badge>{lease.status}</Badge>
												</td>
												<td>
													{time(lease.expiresAt)}
													<br />
													{time(lease.usedAt)}
												</td>
												<td>
													<ScopeList scopes={lease.scopes} />
												</td>
												<td>
													<ConfirmButton
														label="回收"
														danger
														disabled={
															writer.pending ||
															["revoked", "expired"].includes(lease.status)
														}
														diff={
															<Notice danger>
																{lease.id}：{lease.status} → revoked
															</Notice>
														}
														onConfirm={() =>
															writer.run(() =>
																mutate("leases.revoke", { id: lease.id }),
															)
														}
													/>
												</td>
											</tr>
										))}
									</tbody>
								</table>
							</div>
							{!data.leases.length && <Empty />}
						</Panel>
						{writer.error && <Notice danger>{writer.error}</Notice>}
						<Panel
							title="创建新包"
							description="输入变化使旧预览立即失效；以当前版本重新创建。"
						>
							<PackComposer data={data} onActivated={setSelected} />
						</Panel>
					</>
				)}
			</QueryState>
			{leaseToken && (
				<SecretOnce
					title="本次运行租约"
					value={leaseToken}
					onClose={() => setLeaseToken(null)}
				/>
			)}
		</Page>
	);
}
