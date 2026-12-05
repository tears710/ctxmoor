import type { CredentialBinding, Scope } from "@ctxmoor/core";
import { useState } from "react";
import { mutate, useWriter } from "./api";
import {
	Badge,
	ConfirmButton,
	Empty,
	Field,
	Input,
	Metadata,
	Notice,
	ScopeEditor,
	ScopeList,
	Select,
	time,
	validateScopes,
} from "./ui";
export function Credentials({
	credentials,
}: {
	credentials: CredentialBinding[];
}) {
	const [provider, setProvider] = useState("");
	const [scopes, setScopes] = useState<Scope[]>([]);
	const [ttlSeconds, setTtlSeconds] = useState(1800);
	const [secret, setSecret] = useState("");
	const [rotateId, setRotateId] = useState("");
	const [rotateSecret, setRotateSecret] = useState("");
	const writer = useWriter();
	return (
		<div className="ctx-stack">
			<Notice>
				secret 仅通过提交发送给 Broker，不显示 secret 原文、tokenHash 或
				Keychain 定位符。凭据绑定不是登录。
			</Notice>
			<div className="ctx-table-wrap">
				<table className="ctx-table">
					<thead>
						<tr>
							<th>Provider / ID</th>
							<th>版本 / 状态</th>
							<th>绑定掩码</th>
							<th>范围</th>
							<th>轮换到期</th>
							<th>操作</th>
						</tr>
					</thead>
					<tbody>
						{credentials.map((credential) => (
							<tr key={credential.id}>
								<td>
									{credential.provider}
									<p className="ctx-muted">{credential.id}</p>
								</td>
								<td>
									v{credential.version} <Badge>{credential.status}</Badge>
								</td>
								<td>绑定已登记 · ***</td>
								<td>
									<ScopeList scopes={credential.scopes} />
								</td>
								<td>{time(credential.rotationDueAt)}</td>
								<td>
									<ConfirmButton
										label="撤销"
										danger
										disabled={writer.pending || credential.status === "revoked"}
										diff={
											<Notice danger>
												{credential.provider} / {credential.id}：
												{credential.status} → revoked；依赖调用将被拒绝。
											</Notice>
										}
										onConfirm={() =>
											writer.run(() =>
												mutate("credentials.revoke", { id: credential.id }),
											)
										}
									/>
								</td>
							</tr>
						))}
					</tbody>
				</table>
			</div>
			{!credentials.length && <Empty />}
			<details>
				<summary>创建凭据绑定</summary>
				<div className="ctx-stack">
					<div className="ctx-grid">
						<Field label="Provider">
							<Input
								aria-label="凭据 Provider"
								value={provider}
								onChange={(event) => setProvider(event.target.value)}
							/>
						</Field>
						<Field label="TTL（秒，1–86400）">
							<Input
								aria-label="凭据 TTL"
								type="number"
								min={1}
								max={86400}
								value={ttlSeconds}
								onChange={(event) => setTtlSeconds(Number(event.target.value))}
							/>
						</Field>
					</div>
					<ScopeEditor value={scopes} onChange={setScopes} />
					<Field label="Secret（隐藏，不存储于浏览器）">
						<Input
							type="password"
							aria-label="凭据 Secret"
							autoComplete="off"
							value={secret}
							onChange={(event) => setSecret(event.target.value)}
						/>
					</Field>
					<ConfirmButton
						label="创建绑定"
						disabled={writer.pending}
						diff={
							<Metadata
								value={{
									change: "新增凭据绑定",
									provider,
									scopes,
									ttlSeconds,
									secretProvided: !!secret,
								}}
							/>
						}
						onConfirm={() =>
							writer.run(async () => {
								validateScopes(scopes);
								if (!secret || !provider.trim())
									throw new Error("请填写 Provider 和 secret");
								const value = secret;
								setSecret("");
								return mutate("credentials.create", {
									provider: provider.trim(),
									scopes,
									ttlSeconds,
									secret: value,
								});
							})
						}
					/>
				</div>
			</details>
			<details>
				<summary>轮换已有绑定</summary>
				<div className="ctx-stack">
					<Field label="绑定">
						<Select
							label="轮换绑定"
							value={rotateId}
							onChange={setRotateId}
							options={credentials.map((credential) => ({
								value: credential.id,
								label: `${credential.provider} · v${credential.version} · ${credential.status}`,
							}))}
						/>
					</Field>
					<Field label="新 Secret">
						<Input
							aria-label="轮换 Secret"
							type="password"
							autoComplete="off"
							value={rotateSecret}
							onChange={(event) => setRotateSecret(event.target.value)}
						/>
					</Field>
					<ConfirmButton
						label="轮换"
						disabled={writer.pending || !rotateId || !rotateSecret}
						diff={
							<Metadata
								value={{
									id: rotateId,
									change: "当前绑定版本 → 新版本；旧依赖快照失效",
									newSecretProvided: !!rotateSecret,
								}}
							/>
						}
						onConfirm={() =>
							writer.run(async () => {
								const value = rotateSecret;
								setRotateSecret("");
								return mutate("credentials.rotate", {
									id: rotateId,
									secret: value,
								});
							})
						}
					/>
				</div>
			</details>
			{writer.error && <Notice danger>{writer.error}</Notice>}
		</div>
	);
}
