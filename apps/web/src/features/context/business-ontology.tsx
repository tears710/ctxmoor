import { Button } from "@ctxmoor/ui/components/button";
import { Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import {
	type AliasMatch,
	type AliasMatchType,
	type BusinessModel,
	createBusinessEntity,
	createBusinessRelation,
	deleteBusinessEntity,
	deleteBusinessRelation,
	fetchBusinessGraph,
	fetchBusinessModel,
	type OntologyEntity,
	type OntologyRelation,
} from "@/features/context/daemon-client";
import { Panel, ScopeChip, ScreenEmpty } from "@/features/context/ui";

const inputClass =
	"glass-row rounded-lg px-3 py-2 text-[12px] bg-transparent outline-none focus-visible:ring-2 focus-visible:ring-ring/35 rounded-md";

function splitList(value: string): string[] {
	return value
		.split(/[,\s]+/)
		.map((item) => item.trim())
		.filter(Boolean);
}

const ALIAS_TYPES: AliasMatchType[] = ["exact", "close", "broad", "narrow"];

const ALIAS_LABEL: Record<AliasMatchType, string> = {
	exact: "精确",
	close: "近似",
	broad: "上位",
	narrow: "下位",
};

const ALIAS_TITLE: Record<AliasMatchType, string> = {
	exact: "同一实体的精确别名（skos:exactMatch）",
	close: "高度相似但需复核（skos:closeMatch）",
	broad: "上位概念，例如品牌名 → 法人全名（skos:broadMatch）",
	narrow: "下位概念，例如法人全名 → 品牌名（skos:narrowMatch）",
};

/** `名称` defaults to exact; `名称=close` sets the SKOS match type. */
function parseAliasInput(value: string): AliasMatch[] {
	return value
		.split(/[,，]/)
		.map((item) => item.trim())
		.filter(Boolean)
		.map((item) => {
			const [rawName, rawType] = item.split("=");
			const name = rawName?.trim() ?? "";
			const matchType = (rawType?.trim().toLowerCase() ||
				"exact") as AliasMatchType;
			if (!name) throw new Error("别名不能为空");
			if (!ALIAS_TYPES.includes(matchType)) {
				throw new Error("别名类型只能是 exact / close / broad / narrow");
			}
			return { name, matchType };
		});
}

function parseAttributes(value: string): Record<string, unknown> | undefined {
	const text = value.trim();
	if (!text) return undefined;
	const parsed = JSON.parse(text) as unknown;
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
		throw new Error('属性必须是 JSON 对象，例如 {"stage":"POC"}');
	}
	return parsed as Record<string, unknown>;
}

export function BusinessOntologyPanel({
	onChanged,
}: {
	onChanged: () => void;
}) {
	const [model, setModel] = useState<BusinessModel | null>(null);
	const [entities, setEntities] = useState<OntologyEntity[]>([]);
	const [relations, setRelations] = useState<OntologyRelation[]>([]);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState<string | null>(null);

	const [entityType, setEntityType] = useState("account");
	const [entityName, setEntityName] = useState("");
	const [aliases, setAliases] = useState("");
	const [scopes, setScopes] = useState("");
	const [attributes, setAttributes] = useState("");

	const [relationType, setRelationType] = useState("has_contact");
	const [fromId, setFromId] = useState("");
	const [toId, setToId] = useState("");

	const load = useCallback(async () => {
		try {
			const [nextModel, graph] = await Promise.all([
				fetchBusinessModel(),
				fetchBusinessGraph(),
			]);
			setModel(nextModel);
			setEntities(graph.entities);
			setRelations(graph.relations);
			setError(null);
			const selectable = graph.entities;
			setFromId((current) =>
				selectable.some((row) => row.id === current)
					? current
					: (selectable[0]?.id ?? ""),
			);
			setToId((current) =>
				selectable.some((row) => row.id === current)
					? current
					: (selectable[Math.min(1, selectable.length - 1)]?.id ?? ""),
			);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		}
	}, []);

	useEffect(() => {
		void load();
	}, [load]);

	const entityLabel = (id: string) =>
		entities.find((row) => row.id === id)?.name ?? id;
	const typeLabel = (type: string) =>
		model?.entityTypes.find((entry) => entry.type === type)?.label ?? type;
	const relationLabel = (type: string) =>
		model?.relationTypes.find((entry) => entry.type === type)?.label ?? type;

	const addEntity = async () => {
		if (!entityName.trim() || busy) return;
		setBusy("entity");
		setError(null);
		try {
			await createBusinessEntity({
				type: entityType,
				name: entityName.trim(),
				aliasMatches: parseAliasInput(aliases),
				scopes: splitList(scopes),
				attributes: parseAttributes(attributes),
			});
			setEntityName("");
			setAliases("");
			setScopes("");
			setAttributes("");
			await load();
			onChanged();
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(null);
		}
	};

	const addRelation = async () => {
		if (!fromId || !toId || busy) return;
		setBusy("relation");
		setError(null);
		try {
			await createBusinessRelation({
				type: relationType,
				from: fromId,
				to: toId,
			});
			await load();
			onChanged();
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(null);
		}
	};

	const removeEntity = async (id: string) => {
		setBusy(`entity:${id}`);
		try {
			await deleteBusinessEntity(id);
			await load();
			onChanged();
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(null);
		}
	};

	const removeRelation = async (id: string) => {
		setBusy(`relation:${id}`);
		try {
			await deleteBusinessRelation(id);
			await load();
			onChanged();
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(null);
		}
	};

	return (
		<div className="space-y-6">
			<Panel
				kicker="Blueprint"
				title="业务本体蓝本"
				description="技术本体回答“平台会什么”，业务本体回答“这些能力作用在哪些业务对象上”。蓝本定义领域、对象类型与允许的关系；人工维护的实体在重建时不会被删除。"
				badge={
					<ScopeChip muted>
						{model?.entityTypes.length ?? 0} 类型 ·{" "}
						{model?.relationTypes.length ?? 0} 关系
					</ScopeChip>
				}
			>
				<div className="grid gap-3 md:grid-cols-2">
					{model?.domains.map((domain) => {
						const types =
							model.entityTypes.filter((entry) => entry.domain === domain.id) ??
							[];
						return (
							<div key={domain.id} className="glass-row rounded-xl p-3">
								<div className="flex items-baseline justify-between gap-2">
									<span className="text-[12.5px] font-medium">
										{domain.label}
									</span>
									<span className="text-muted-foreground text-[10.5px]">
										{types.length} 类对象
									</span>
								</div>
								<p className="text-muted-foreground mt-0.5 text-[11px]">
									{domain.description}
								</p>
								<div className="mt-2 flex flex-wrap gap-1.5">
									{types.map((type) => (
										<button
											key={type.type}
											type="button"
											title={type.description}
											onClick={() => setEntityType(type.type)}
											className="border-border bg-card/70 hover:border-primary/40 rounded-full border px-2 py-0.5 font-mono text-[10.5px]"
										>
											{type.label}
											<span className="text-muted-foreground">
												{" "}
												{type.type}
											</span>
										</button>
									))}
								</div>
							</div>
						);
					})}
				</div>
				<div className="text-muted-foreground mt-3 flex flex-wrap gap-1.5 text-[10.5px]">
					{(model?.relationTypes ?? []).map((relation) => (
						<span
							key={relation.type}
							className="border-border/70 rounded-full border px-2 py-0.5"
							title={relation.description}
						>
							{relation.label}
							<span className="opacity-60">
								{" "}
								{relation.from.join("/")} → {relation.to.join("/")}
							</span>
						</span>
					))}
				</div>
			</Panel>

			<Panel
				kicker="Entities"
				title="业务对象"
				description="Owner 手工维护的业务实体。每一步写入都会记入审计（ontology.business.*）。"
				badge={<ScopeChip muted>{entities.length} 个对象</ScopeChip>}
			>
				<div className="grid gap-2 lg:grid-cols-[140px_1fr_1fr_1fr_1fr_auto]">
					<select
						className={inputClass}
						value={entityType}
						onChange={(event) => setEntityType(event.target.value)}
					>
						{(model?.entityTypes ?? []).map((type) => (
							<option key={type.type} value={type.type}>
								{type.label}
							</option>
						))}
					</select>
					<input
						className={inputClass}
						placeholder="名称，例如 某集团"
						value={entityName}
						onChange={(event) => setEntityName(event.target.value)}
					/>
					<input
						className={inputClass}
						placeholder="别名，逗号分隔；名称=exact/close/broad/narrow"
						value={aliases}
						onChange={(event) => setAliases(event.target.value)}
					/>
					<input
						className={inputClass}
						placeholder="scope，逗号分隔"
						value={scopes}
						onChange={(event) => setScopes(event.target.value)}
					/>
					<input
						className={inputClass}
						placeholder='属性 JSON，如 {"stage":"POC"}'
						value={attributes}
						onChange={(event) => setAttributes(event.target.value)}
					/>
					<Button
						size="sm"
						disabled={busy !== null || !entityName.trim()}
						onClick={() => void addEntity()}
					>
						<Plus className="size-3.5" />
						{busy === "entity" ? "保存中…" : "添加对象"}
					</Button>
				</div>

				{entities.length === 0 ? (
					<ScreenEmpty
						icon={<Plus />}
						title="还没有业务对象"
						description="先从客户、项目、人员开始录入，或在接入文档中按业务类型导入实体。"
					/>
				) : (
					<div className="mt-3 overflow-x-auto">
						<table className="w-full border-collapse text-left text-[11.5px]">
							<thead>
								<tr className="text-muted-foreground text-[10px] tracking-[0.12em] uppercase">
									<th className="pb-2 font-medium">名称</th>
									<th className="pb-2 font-medium">别名</th>
									<th className="pb-2 font-medium">类型</th>
									<th className="pb-2 font-medium">属性</th>
									<th className="pb-2 font-medium">Scope</th>
									<th className="pb-2 font-medium">证据</th>
									<th className="pb-2" />
								</tr>
							</thead>
							<tbody className="divide-border/50 divide-y">
								{entities.map((entity) => (
									<tr key={entity.id} className="align-top">
										<td className="py-2 pr-3 font-medium">{entity.name}</td>
										<td className="py-2 pr-3">
											{entity.aliasMatches.length === 0 ? (
												<span className="text-muted-foreground">—</span>
											) : (
												<div className="flex flex-wrap gap-1">
													{entity.aliasMatches.map((match) => (
														<span
															key={match.name}
															title={ALIAS_TITLE[match.matchType]}
															className="border-border/70 inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px]"
														>
															{match.name}
															<span className="text-muted-foreground">
																{ALIAS_LABEL[match.matchType]}
															</span>
														</span>
													))}
												</div>
											)}
										</td>
										<td className="py-2 pr-3 whitespace-nowrap">
											{typeLabel(entity.type)}
										</td>
										<td className="text-muted-foreground py-2 pr-3 font-mono text-[10.5px]">
											{Object.entries(entity.attributes).length === 0
												? "—"
												: Object.entries(entity.attributes)
														.map(([key, value]) => `${key}=${String(value)}`)
														.join("，")}
										</td>
										<td className="py-2 pr-3">
											<div className="flex flex-wrap gap-1">
												{entity.scopes.length === 0 ? (
													<span className="text-muted-foreground">未打标</span>
												) : (
													entity.scopes.map((scope) => (
														<ScopeChip key={scope} muted>
															{scope}
														</ScopeChip>
													))
												)}
											</div>
										</td>
										<td className="text-muted-foreground py-2 pr-3 font-mono text-[10.5px]">
											{entity.evidenceRef ?? "—"}
										</td>
										<td className="py-2">
											<Button
												variant="ghost"
												size="sm"
												disabled={busy !== null}
												onClick={() => void removeEntity(entity.id)}
											>
												<Trash2 className="size-3.5" />
											</Button>
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				)}
			</Panel>

			<Panel
				kicker="Relations"
				title="业务关系"
				description="只能建立蓝本允许的类型组合；非法组合会被 daemon 拒绝。"
				badge={<ScopeChip muted>{relations.length} 条关系</ScopeChip>}
			>
				<div className="grid gap-2 lg:grid-cols-[1fr_1fr_1fr_auto]">
					<select
						className={inputClass}
						value={relationType}
						onChange={(event) => setRelationType(event.target.value)}
					>
						{(model?.relationTypes ?? []).map((relation) => (
							<option key={relation.type} value={relation.type}>
								{relation.label}（{relation.type}）
							</option>
						))}
					</select>
					<select
						className={inputClass}
						value={fromId}
						onChange={(event) => setFromId(event.target.value)}
					>
						<option value="">选择起点</option>
						{entities.map((entity) => (
							<option key={entity.id} value={entity.id}>
								{typeLabel(entity.type)} · {entity.name}
							</option>
						))}
					</select>
					<select
						className={inputClass}
						value={toId}
						onChange={(event) => setToId(event.target.value)}
					>
						<option value="">选择终点</option>
						{entities.map((entity) => (
							<option key={entity.id} value={entity.id}>
								{typeLabel(entity.type)} · {entity.name}
							</option>
						))}
					</select>
					<Button
						size="sm"
						disabled={busy !== null || !fromId || !toId}
						onClick={() => void addRelation()}
					>
						<Plus className="size-3.5" />
						{busy === "relation" ? "保存中…" : "添加关系"}
					</Button>
				</div>

				{relations.length === 0 ? (
					<ScreenEmpty
						icon={<Plus />}
						title="还没有业务关系"
						description="例如：客户 → 联系人、商机 → 项目、合同 → 客户。"
					/>
				) : (
					<ul className="divide-border/50 mt-3 divide-y">
						{relations.map((relation) => (
							<li
								key={relation.id}
								className="flex items-center justify-between gap-3 py-2 text-[11.5px]"
							>
								<span>
									<span className="font-medium">
										{entityLabel(relation.fromEntityId)}
									</span>
									<span className="text-muted-foreground mx-1.5">
										—{relationLabel(relation.type)}→
									</span>
									<span className="font-medium">
										{entityLabel(relation.toEntityId)}
									</span>
								</span>
								<Button
									variant="ghost"
									size="sm"
									disabled={busy !== null}
									onClick={() => void removeRelation(relation.id)}
								>
									<Trash2 className="size-3.5" />
								</Button>
							</li>
						))}
					</ul>
				)}
			</Panel>

			{error ? <p className="text-destructive text-sm">{error}</p> : null}
		</div>
	);
}
