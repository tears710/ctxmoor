import { GitHubIcon, GoogleIcon } from "@/components/brand-icons";
import { authClient } from "@/lib/auth-client";
import { authSuccess } from "./account";
import { useWriter } from "./api";
import { ConfirmButton, Notice } from "./ui";

export type SocialProvider = "github" | "google";
export function OAuthConnections({
	enabledProviders,
	linkedProviders,
}: {
	enabledProviders?: readonly SocialProvider[];
	linkedProviders: readonly string[];
}) {
	const writer = useWriter();
	const providers = [
		{ id: "github", name: "GitHub", icon: <GitHubIcon className="size-4" /> },
		{ id: "google", name: "Google", icon: <GoogleIcon className="size-4" /> },
	] as const;
	return (
		<div className="ctx-stack">
			{enabledProviders === undefined ? (
				<Notice>
					服务器启用的 OAuth 名单尚未由 RootConfig
					提供，暂不显示新增绑定入口；不会假定 GitHub / Google 已启用。
				</Notice>
			) : enabledProviders.length === 0 ? (
				<Notice>服务器未启用 OAuth 登录方式。</Notice>
			) : (
				<div className="ctx-inline">
					{providers
						.filter(
							(provider) =>
								enabledProviders.includes(provider.id) &&
								!linkedProviders.includes(provider.id),
						)
						.map((provider) => (
							<ConfirmButton
								key={provider.id}
								label={`绑定 ${provider.name}`}
								disabled={writer.pending}
								diff={
									<div className="ctx-inline">
										{provider.icon}
										<p>
											当前人类账户 → 新增 {provider.name}{" "}
											登录方式。将跳转到服务器启用的 OAuth 提供方。
										</p>
									</div>
								}
								onConfirm={() =>
									writer.run(async () => {
										if (!enabledProviders.includes(provider.id))
											throw new Error("服务器未启用该 OAuth 提供方");
										const callbackURL = new URL(
											"/context/account/profile",
											window.location.origin,
										).toString();
										return authSuccess(
											await authClient.linkSocial({
												provider: provider.id,
												callbackURL,
												errorCallbackURL: callbackURL,
											}),
										);
									}, "")
								}
							/>
						))}
				</div>
			)}
			{writer.error && <Notice danger>{writer.error}</Notice>}
		</div>
	);
}
