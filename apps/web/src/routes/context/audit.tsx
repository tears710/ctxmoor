import type { ActivationKind } from "@ctxmoor/core";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useRpc } from "@/features/context/api";
import type { AuditFilter } from "@/features/context/types";
import {
	Badge,
	Button,
	dateValue,
	Empty,
	Field,
	Input,
	Metadata,
	Notice,
	Page,
	Panel,
	QueryState,
	Select,
	time,
} from "@/features/context/ui";
export const Route = createFileRoute("/context/audit")({
	validateSearch: (search: Record<string, unknown>): { traceId?: string } => ({
		traceId: typeof search.traceId === "string" ? search.traceId : undefined,
	}),
	component: Audit,
});
function Audit() {
	const search = Route.useSearch();
	const [trace, setTrace] = useState(search.traceId ?? "");
	const [traceFilter, setTraceFilter] = useState("");
	const [taskId, setTaskId] = useState("");
	const [packId, setPackId] = useState("");
	const [actor, setActor] = useState("");
	const [kind, setKind] = useState("");
	const [result, setResult] = useState("");
	const [from, setFrom] = useState("");
	const [to, setTo] = useState("");
	const [filter, setFilter] = useState<AuditFilter>({ limit: 100 });
	const [replaying, setReplaying] = useState(false);
	const events = useRpc("audit.query", filter);
	const detail = useRpc(
		"audit.query",
		{ traceId: trace, limit: 1000 },
		!!trace,
	);
	const replay = useRpc(
		"audit.replay",
		{ traceId: trace },
		!!trace && replaying,
	);
	useEffect(() => {
		setTrace(search.traceId ?? "");
		setReplaying(false);
	}, [search.traceId]);
	function openTrace(value: string) {
		setTrace(value);
		setReplaying(false);
	}
	return (
		<Page
			title="审计与回放"
			subtitle="按 Trace 核对完整授权快照与调用证据。回放只读取历史，不重新执行、不重签权限。"
		>
			<Panel title="查询真实事件">
				<form
					className="ctx-stack"
					onSubmit={(event) => {
						event.preventDefault();
						setFilter({
							...(traceFilter.trim() ? { traceId: traceFilter.trim() } : {}),
							...(taskId.trim() ? { taskId: taskId.trim() } : {}),
							...(packId.trim() ? { packId: packId.trim() } : {}),
							...(actor.trim() ? { actor: actor.trim() } : {}),
							...(kind ? { kind: kind as ActivationKind } : {}),
							...(result ? { result: result as AuditFilter["result"] } : {}),
							from: dateValue(from),
							to: dateValue(to),
							limit: 1000,
						});
					}}
				>
					<div className="ctx-grid">
						<Field label="Trace ID">
							<Input
								aria-label="过滤 Trace ID"
								value={traceFilter}
								onChange={(event) => setTraceFilter(event.target.value)}
							/>
						</Field>
						<Field label="Task ID">
							<Input
								aria-label="过滤 Task ID"
								value={taskId}
								onChange={(event) => setTaskId(event.target.value)}
							/>
						</Field>
						<Field label="Pack ID">
							<Input
								aria-label="过滤 Pack ID"
								value={packId}
								onChange={(event) => setPackId(event.target.value)}
							/>
						</Field>
						<Field label="执行者">
							<Input
								aria-label="过滤执行者"
								value={actor}
								onChange={(event) => setActor(event.target.value)}
							/>
						</Field>
						<Field label="阶段">
							<Select
								label="过滤阶段"
								value={kind}
								onChange={setKind}
								empty="全部"
								options={["load", "cite", "call", "deny", "writeback"].map(
									(value) => ({ value, label: value }),
								)}
							/>
						</Field>
						<Field label="结果">
							<Select
								label="过滤结果"
								value={result}
								onChange={setResult}
								empty="全部"
								options={[
									"allowed",
									"denied",
									"succeeded",
									"failed",
									"unknown",
								].map((value) => ({ value, label: value }))}
							/>
						</Field>
						<Field label="开始时间">
							<Input
								aria-label="审计开始时间"
								type="datetime-local"
								value={from}
								onChange={(event) => setFrom(event.target.value)}
							/>
						</Field>
						<Field label="结束时间">
							<Input
								aria-label="审计结束时间"
								type="datetime-local"
								value={to}
								onChange={(event) => setTo(event.target.value)}
							/>
						</Field>
					</div>
					<Button type="submit" disabled={events.isFetching}>
						查询
					</Button>
				</form>
			</Panel>
			<Panel
				title="事件列表"
				description="查询最多 1000 条；点击 Trace 查看该 Trace 的完整历史回放。"
			>
				<QueryState pending={events.isPending} error={events.error}>
					<div className="ctx-table-wrap">
						<table className="ctx-table">
							<thead>
								<tr>
									<th>时间</th>
									<th>阶段 / 结果</th>
									<th>执行者</th>
									<th>请求 / 证据</th>
									<th>Trace</th>
								</tr>
							</thead>
							<tbody>
								{events.data?.map((event) => (
									<tr key={event.id}>
										<td>{time(event.occurredAt)}</td>
										<td>
											{event.kind ?? "审计"} <Badge>{event.result}</Badge>
										</td>
										<td>{event.actor}</td>
										<td>
											{event.requestId ?? "—"}
											<br />
											{event.evidenceRef ?? "—"}
										</td>
										<td>
											<Button
												variant="ghost"
												size="sm"
												onClick={() => openTrace(event.traceId)}
											>
												{event.traceId}
											</Button>
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
					{!events.data?.length && <Empty />}
				</QueryState>
			</Panel>
			{trace && (
				<Panel title={`Trace 详情 · ${trace}`}>
					<Notice>
						所有对象按各自 ID、source 和 traceId
						展示，不按位置拼接其他请求、包或证据。
					</Notice>
					<QueryState pending={detail.isPending} error={detail.error}>
						<div className="ctx-stack">
							{detail.data?.map((event) => (
								<article key={event.id} className="ctx-review">
									<h3>
										{event.id} · {time(event.occurredAt)}
									</h3>
									<Metadata value={event} />
								</article>
							))}
							{!detail.data?.length && <Empty>该 Trace 未找到审计事件。</Empty>}
						</div>
					</QueryState>
					<Button
						variant="outline"
						onClick={() => setReplaying(true)}
						disabled={replay.isFetching}
					>
						读取完整只读回放
					</Button>
					{replaying && (
						<QueryState pending={replay.isPending} error={replay.error}>
							<div className="ctx-stack">
								{replay.data?.map((entry) => (
									<article
										key={`${entry.source}:${entry.id}`}
										className="ctx-review"
									>
										<h3>
											<Badge>{entry.source}</Badge> {time(entry.occurredAt)} ·{" "}
											{entry.kind ?? "审计"} · {entry.result}
										</h3>
										<Metadata value={entry} />
									</article>
								))}
								{!replay.data?.length && <Empty>没有历史回放条目。</Empty>}
							</div>
						</QueryState>
					)}
				</Panel>
			)}
		</Page>
	);
}
