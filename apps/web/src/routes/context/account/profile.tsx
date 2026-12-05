import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { AccountSection, authSuccess } from "@/features/context/account";
import { useWriter } from "@/features/context/api";
import { OAuthConnections } from "@/features/context/oauth-connections";
import {
	ConfirmButton,
	Empty,
	Field,
	Input,
	Metadata,
	Notice,
	Page,
	Panel,
	QueryState,
} from "@/features/context/ui";
import { authClient } from "@/lib/auth-client";
import { isTauri } from "@/lib/desktop";
export const Route = createFileRoute("/context/account/profile")({
	component: Profile,
});
function Profile() {
	const { data: session } = authClient.useSession();
	const [name, setName] = useState(session?.user.name ?? "");
	const [image, setImage] = useState(session?.user.image ?? "");
	const writer = useWriter();
	const providers = useQuery({
		queryKey: ["context", "oauth-providers"],
		queryFn: async () => {
			const response = await fetch(
				isTauri()
					? "http://127.0.0.1:8787/api/auth/providers"
					: "/api/auth/providers",
				{ credentials: "include", cache: "no-store" },
			);
			if (!response.ok) throw new Error("OAuth 提供方配置不可用");
			const body: unknown = await response.json();
			if (
				!body ||
				typeof body !== "object" ||
				!("providers" in body) ||
				!Array.isArray(body.providers)
			)
				throw new Error("OAuth 配置格式无效");
			return body.providers.filter(
				(value): value is "github" | "google" =>
					value === "github" || value === "google",
			);
		},
		retry: false,
	});
	const accounts = useQuery({
		queryKey: ["context", session?.user.id, "human", "accounts"],
		queryFn: async () =>
			authSuccess(await authClient.listAccounts()).data ?? [],
		retry: false,
	});
	useEffect(() => {
		setName(session?.user.name ?? "");
		setImage(session?.user.image ?? "");
	}, [session?.user.name, session?.user.image]);
	return (
		<Page
			title="个人资料"
			subtitle="修改真实人类资料与登录方式。与 Agent 身份、本机确认码和 MCP 令牌分离。"
		>
			<AccountSection>
				<Panel title="名称与头像">
					<div className="ctx-stack">
						<p className="ctx-muted">
							{session?.user.email} ·{" "}
							{session?.user.emailVerified ? "邮箱已验证" : "邮箱未验证"}
						</p>
						<Field label="名称">
							<Input
								aria-label="个人名称"
								value={name}
								onChange={(event) => setName(event.target.value)}
							/>
						</Field>
						<Field label="头像 HTTPS URL（留空移除）">
							<Input
								aria-label="头像 URL"
								type="url"
								value={image}
								onChange={(event) => setImage(event.target.value)}
							/>
						</Field>
						<ConfirmButton
							label="更新个人资料"
							disabled={writer.pending}
							diff={
								<Metadata
									value={{
										old: {
											name: session?.user.name,
											image: session?.user.image,
										},
										new: { name: name.trim(), image: image.trim() || null },
									}}
								/>
							}
							onConfirm={() =>
								writer.run(async () => {
									if (!name.trim()) throw new Error("名称不能为空");
									if (image.trim()) {
										const url = new URL(image.trim());
										if (
											url.protocol !== "https:" ||
											url.username ||
											url.password
										)
											throw new Error("头像必须为无凭据的 HTTPS 地址");
									}
									const result = authSuccess(
										await authClient.updateUser({
											name: name.trim(),
											image: image.trim() || null,
										}),
									);
									await authClient.getSession({
										query: { disableCookieCache: true },
									});
									return result;
								}, "个人资料已更新")
							}
						/>
					</div>
				</Panel>
				<Panel
					title="已绑定登录方式"
					description="列表直接来自 Better Auth；不展示 OAuth token。"
				>
					<QueryState pending={accounts.isPending} error={accounts.error}>
						<div className="ctx-stack">
							{accounts.data?.map((account) => (
								<div key={account.id} className="ctx-inline">
									<strong>{account.providerId}</strong>
									{account.providerId !== "credential" && (
										<ConfirmButton
											label="解除绑定"
											danger
											disabled={
												writer.pending || (accounts.data?.length ?? 0) <= 1
											}
											diff={
												<Notice danger>
													{account.providerId}：已绑定 →
													解除绑定；必须保留至少一种登录方式。
												</Notice>
											}
											onConfirm={() =>
												writer.run(async () => {
													const result = authSuccess(
														await authClient.unlinkAccount({
															accountId: account.id,
														}),
													);
													await accounts.refetch();
													return result;
												})
											}
										/>
									)}
								</div>
							))}
							{!accounts.data?.length && <Empty />}
						</div>
					</QueryState>
					<OAuthConnections
						enabledProviders={providers.data}
						linkedProviders={
							accounts.data?.map((account) => account.providerId) ?? []
						}
					/>
				</Panel>
				{writer.error && <Notice danger>{writer.error}</Notice>}
			</AccountSection>
		</Page>
	);
}
