import type { Scope } from "@ctxmoor/core";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { AccountSection } from "@/features/context/account";
import { mutate, useRpc, useWriter } from "@/features/context/api";
import {
	Badge,
	ConfirmButton,
	Empty,
	Field,
	Input,
	Metadata,
	Notice,
	Page,
	Panel,
	QueryState,
	ScopeEditor,
	ScopeList,
	SecretOnce,
	time,
	validateScopes,
} from "@/features/context/ui";
export const Route = createFileRoute("/context/account/tokens")({
	component: Tokens,
});
function Tokens() {
	const tokens = useRpc("personalTokens.list", undefined);
	const [name, setName] = useState("");
	const [scopes, setScopes] = useState<Scope[]>([]);
	const [ttlSeconds, setTtlSeconds] = useState(1800);
	const [secret, setSecret] = useState<string | null>(null);
	const writer = useWriter();
	return (
		<Page
			title="个人 MCP 令牌"
			subtitle="人类只读 MCP 访问。精确资源 ID 与读取范围，不转换为全资源权限，不代替登录。"
		>
			<AccountSection>
				<Panel title="个人令牌">
					<QueryState pending={tokens.isPending} error={tokens.error}>
						<div className="ctx-table-wrap">
							<table className="ctx-table">
								<thead>
									<tr>
										<th>名称 / 掩码</th>
										<th>状态</th>
										<th>只读范围</th>
										<th>到期 / 最近使用</th>
										<th>操作</th>
									</tr>
								</thead>
								<tbody>
									{tokens.data?.map((token) => (
										<tr key={token.id}>
											<td>
												<strong>{token.name}</strong>
												{token.prefix}…<p className="ctx-muted">{token.id}</p>
											</td>
											<td>
												<Badge>
													{token.status === "active" &&
													token.expiresAt <= Date.now()
														? "expired"
														: token.status}
												</Badge>
											</td>
											<td>
												<ScopeList scopes={token.scopes} />
											</td>
											<td>
												{time(token.expiresAt)}
												<br />
												{time(token.lastUsedAt)}
											</td>
											<td>
												<ConfirmButton
													label="撤销"
													danger
													disabled={
														writer.pending || token.status === "revoked"
													}
													diff={
														<Notice danger>
															{token.name} / {token.id}：{token.status} →
															revoked
														</Notice>
													}
													onConfirm={() =>
														writer.run(() =>
															mutate("personalTokens.revoke", { id: token.id }),
														)
													}
												/>
											</td>
										</tr>
									))}
								</tbody>
							</table>
						</div>
						{!tokens.data?.length && <Empty />}
					</QueryState>
					<ConfirmButton
						label="撤销全部个人令牌"
						danger
						disabled={writer.pending}
						diff={
							<Notice danger>
								当前 Owner 的所有有效个人 MCP 令牌 → revoked。人类登录会话不变。
							</Notice>
						}
						onConfirm={() =>
							writer.run(() => mutate("personalTokens.revokeAll", undefined))
						}
					/>
				</Panel>
				<Panel
					title="创建只读令牌"
					description="列表响应无 secret。明文仅创建响应一次显示，关闭即清除。"
				>
					<div className="ctx-stack">
						<div className="ctx-grid">
							<Field label="名称">
								<Input
									aria-label="个人令牌名称"
									value={name}
									onChange={(event) => setName(event.target.value)}
								/>
							</Field>
							<Field label="TTL（秒，1–86400）">
								<Input
									type="number"
									min={1}
									max={86400}
									aria-label="个人令牌 TTL"
									value={ttlSeconds}
									onChange={(event) =>
										setTtlSeconds(Number(event.target.value))
									}
								/>
							</Field>
						</div>
						<ScopeEditor value={scopes} onChange={setScopes} readOnly />
						<ConfirmButton
							label="创建令牌"
							disabled={writer.pending}
							diff={
								<Metadata
									value={{
										change: "新增个人只读令牌",
										name,
										scopes,
										ttlSeconds,
									}}
								/>
							}
							onConfirm={() =>
								writer.run(async () => {
									validateScopes(scopes, true);
									if (!name.trim()) throw new Error("请填写令牌名称");
									const result = await mutate("personalTokens.create", {
										name: name.trim(),
										scopes,
										ttlSeconds,
									});
									setSecret(result.secret);
									return result.token;
								}, "只读令牌已创建")
							}
						/>
					</div>
				</Panel>
				{writer.error && <Notice danger>{writer.error}</Notice>}
			</AccountSection>
			{secret && (
				<SecretOnce
					title="个人 MCP Secret · 仅显示一次"
					value={secret}
					onClose={() => setSecret(null)}
				/>
			)}
		</Page>
	);
}
