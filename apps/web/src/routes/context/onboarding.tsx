import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import {
	mutate,
	query,
	useRpc,
	useSnapshot,
	useWriter,
} from "@/features/context/api";
import { GrantEditor } from "@/features/context/grant-editor";
import { PackComposer } from "@/features/context/pack-composer";
import { Registration } from "@/features/context/registration";
import type { ScanResult } from "@/features/context/types";
import {
	Badge,
	Button,
	Check,
	ConfirmButton,
	Empty,
	Field,
	Input,
	Notice,
	Page,
	Panel,
	QueryState,
	SecretOnce,
	Select,
	time,
} from "@/features/context/ui";
export const Route = createFileRoute("/context/onboarding")({
	component: Onboarding,
});
function Onboarding() {
	const owner = useRpc("owner.status", undefined);
	const snapshot = useSnapshot();
	const [code, setCode] = useState("");
	const [scan, setScan] = useState<ScanResult | null>(null);
	const [selected, setSelected] = useState<string[]>([]);
	const [packId, setPackId] = useState("");
	const [agentId, setAgentId] = useState("");
	const [leaseToken, setLeaseToken] = useState<string | null>(null);
	const writer = useWriter();
	const currentScan = scan ?? snapshot.data?.scan;
	const calls = useRpc(
		"audit.query",
		{ packId, kind: "call", limit: 1000 },
		!!packId && owner.data?.isOwner === true,
	);
	const successfulCall =
		calls.data?.some(
			(event) =>
				event.kind === "call" &&
				event.result === "succeeded" &&
				event.policy.packId === packId,
		) === true;
	const pack = snapshot.data?.packs.find((item) => item.id === packId);
	const steps = [
		{
			title: "登录与本机 Owner 确认",
			done: owner.data?.isOwner === true,
			text: "已有真实人类会话；首次绑定还需本机终端确认码。",
		},
		{
			title: "只读扫描",
			done:
				currentScan?.run.status === "completed" ||
				currentScan?.run.status === "partial",
			text: "读取本机元数据，不执行发现的配置，不保留配置中的 secret。",
		},
		{
			title: "选择与登记",
			done: selected.length > 0,
			text: "只登记勾选项，手动补齐真实版本与范围；登记不等于获权。",
		},
		{
			title: "评测与授权 Diff",
			done:
				snapshot.data?.grants.some(
					(grant) =>
						grant.status === "active" &&
						grant.mode !== "deny" &&
						grant.expiresAt > Date.now(),
				) === true,
			text: "评测通过后，核对服务器 Diff 再提交精确范围。",
		},
		{
			title: "首包预览与激活",
			done: pack?.status === "active",
			text: "当前输入对应当前指纹；签发短期运行租约。",
		},
		{
			title: "Agent 实际 MCP 取包",
			done: successfulCall,
			text: "必须有该包的真实 MCP 成功取包证据；这不代表 Skill 或业务工具已经执行。",
		},
	];
	return (
		<Page
			title="首次激活"
			subtitle="从真实身份到第一次有效调用。每一步保留边界，不以 UI 进度代替执行证据。"
		>
			<Panel
				title={successfulCall ? "该包首次调用已有成功证据" : "激活尚未完成"}
			>
				<div className="ctx-stack">
					{steps.map((step, index) => (
						<div className="ctx-step" key={step.title}>
							<span className="ctx-step-number">0{index + 1}</span>
							<div>
								<strong>
									{step.title}{" "}
									<Badge>
										{step.done
											? index === 2
												? "已选择"
												: "有真实状态"
											: "待完成"}
									</Badge>
								</strong>
								<p>{step.text}</p>
							</div>
						</div>
					))}
				</div>
			</Panel>
			{!owner.data?.bound && (
				<Panel
					title="绑定本机 Owner"
					description="在运行 daemon 的本机终端获取确认码。此码仅用于本机激活，不是登录口令，不入 localStorage。"
				>
					<div className="ctx-stack">
						<Field label="本机确认码">
							<Input
								aria-label="本机 Owner 确认码"
								type="password"
								autoComplete="off"
								value={code}
								onChange={(event) => setCode(event.target.value)}
							/>
						</Field>
						<ConfirmButton
							label="将当前人类账户绑定为本机 Owner"
							disabled={writer.pending || !code.trim()}
							diff={
								<Notice>
									未绑定 → 当前已登录人类账户成为 Owner；确认码不会保存或显示在
									Diff。
								</Notice>
							}
							onConfirm={() =>
								writer.run(async () => {
									const value = code.trim();
									setCode("");
									return mutate("owner.bind", { code: value });
								}, "Owner 绑定已提交")
							}
						/>
					</div>
				</Panel>
			)}
			{owner.data?.isOwner && (
				<QueryState pending={snapshot.isPending} error={snapshot.error}>
					{snapshot.data && (
						<>
							<Panel
								title="扫描与选择"
								description="扫描失败 / 部分完成均保留真实状态；不自动选择所有能力。"
							>
								<div className="ctx-inline">
									<ConfirmButton
										label="开始本机只读扫描"
										disabled={writer.pending}
										diff={
											<Notice>
												新增一次扫描记录；读取受限配置元数据，不执行能力。
											</Notice>
										}
										onConfirm={() =>
											writer.run(async () => {
												const result = await mutate("scan.start", undefined);
												const latest = await query("scan.result", {
													id: result.run.id,
												});
												setScan(latest ?? result);
												setSelected([]);
												return result;
											}, "扫描请求完成，查看真实结果")
										}
									/>
									{currentScan && (
										<Button
											variant="ghost"
											disabled={writer.pending}
											onClick={() =>
												void writer.run(async () => {
													const result = await query("scan.result", {
														id: currentScan.run.id,
													});
													setScan(result);
													return result;
												}, "")
											}
										>
											刷新本次扫描
										</Button>
									)}
								</div>
								{currentScan ? (
									<div className="ctx-stack">
										<p>
											扫描 {currentScan.run.id} ·{" "}
											<Badge>{currentScan.run.status}</Badge> ·{" "}
											{time(currentScan.run.finishedAt)}
										</p>
										{currentScan.run.error && (
											<Notice danger>{currentScan.run.error}</Notice>
										)}
										{currentScan.candidates.map((candidate) => (
											<div key={candidate.id}>
												<Check
													checked={selected.includes(candidate.id)}
													disabled={candidate.kind === "credential_risk"}
													onChange={(checked) =>
														setSelected(
															checked
																? [...selected, candidate.id]
																: selected.filter((id) => id !== candidate.id),
														)
													}
												>
													{candidate.name} <Badge>{candidate.kind}</Badge>
												</Check>
												<p className="ctx-muted">
													{candidate.sourcePath ?? "来源未提供"}
												</p>
												{candidate.risks.length > 0 && (
													<p className="ctx-muted">
														风险：{candidate.risks.join("、")}
													</p>
												)}
											</div>
										))}
										{!currentScan.candidates.length && (
											<Empty>
												未发现候选项。可在 Agent / 能力页手动登记真实配置。
											</Empty>
										)}
									</div>
								) : (
									<Empty>尚无扫描记录。</Empty>
								)}
							</Panel>
							{currentScan?.candidates
								.filter(
									(candidate) =>
										selected.includes(candidate.id) &&
										candidate.kind !== "credential_risk",
								)
								.map((candidate) => (
									<Panel
										key={candidate.id}
										title={`登记选中项 · ${candidate.name}`}
										description="不会自动把扫描路径或未知 MCP 配置提升为执行权限。"
									>
										<Registration candidate={candidate} />
									</Panel>
								))}
							<Panel
								title="评测与精确授权"
								description="先到能力页运行真实评测，返回后计算服务器授权 Diff。"
							>
								<Link to="/context/capabilities">
									查看登记能力、评测与工具依赖 →
								</Link>
								<GrantEditor
									agents={snapshot.data.agents}
									capabilities={snapshot.data.capabilities}
								/>
							</Panel>
							<Panel title="创建首包">
								<PackComposer data={snapshot.data} onActivated={setPackId} />
							</Panel>
							<Panel
								title="租约与实际调用"
								description="浏览器不伪造 MCP 调用。把一次性 Agent Key 配置到真实客户端，由 Agent 使用租约调用。"
							>
								<div className="ctx-stack">
									<div className="ctx-grid">
										<Field label="跟踪包">
											<Select
												label="首次调用跟踪包"
												value={packId}
												onChange={setPackId}
												options={snapshot.data.packs.map((item) => ({
													value: item.id,
													label: `${item.task} · ${item.status}`,
												}))}
											/>
										</Field>
										<Field label="Agent">
											<Select
												label="首次调用 Agent"
												value={agentId}
												onChange={setAgentId}
												options={snapshot.data.agents.map((agent) => ({
													value: agent.id,
													label: `${agent.name} · ${agent.hasKey ? "已有 Key" : "未签发 Key"}`,
												}))}
											/>
										</Field>
									</div>
									<ConfirmButton
										label="签发首包运行租约"
										disabled={
											writer.pending ||
											!packId ||
											!agentId ||
											pack?.status !== "active"
										}
										diff={
											<Notice>
												新增短期租约：{packId} / {agentId}，TTL 1800
												秒；这一步不完成实际调用。
											</Notice>
										}
										onConfirm={() =>
											writer.run(async () => {
												const issued = await mutate("leases.issue", {
													packId,
													agentId,
													ttlSeconds: 1800,
												});
												setLeaseToken(issued.token);
												return issued.lease;
											})
										}
									/>
									<Link to="/context/agents">签发一次性 Agent Key →</Link>
									{packId ? (
										<QueryState pending={calls.isPending} error={calls.error}>
											<Notice danger={!successfulCall}>
												{successfulCall
													? "此包已有实际成功调用证据。"
													: "尚无此包的成功调用证据，首次激活未完成。"}
											</Notice>
											{calls.data?.map((event) => (
												<p key={event.id}>
													{time(event.occurredAt)} · {event.result} ·{" "}
													<Link
														to="/context/audit"
														search={{ traceId: event.traceId }}
													>
														{event.traceId}
													</Link>
												</p>
											))}
										</QueryState>
									) : (
										<Empty>选择包后读取该包调用记录。</Empty>
									)}
									<Button
										variant="outline"
										disabled={!packId || calls.isFetching}
										onClick={() => void calls.refetch()}
									>
										刷新实际调用状态
									</Button>
								</div>
							</Panel>
						</>
					)}
				</QueryState>
			)}
			{writer.error && <Notice danger>{writer.error}</Notice>}
			{leaseToken && (
				<SecretOnce
					title="首包运行租约"
					value={leaseToken}
					onClose={() => setLeaseToken(null)}
				/>
			)}
		</Page>
	);
}
