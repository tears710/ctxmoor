import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { AccountSection, authSuccess } from "@/features/context/account";
import { useWriter } from "@/features/context/api";
import {
	Badge,
	Check,
	ConfirmButton,
	Empty,
	Field,
	Input,
	Notice,
	Page,
	Panel,
	QueryState,
	time,
} from "@/features/context/ui";
import { authClient } from "@/lib/auth-client";
export const Route = createFileRoute("/context/account/security")({
	component: Security,
});
function Security() {
	const { data: current } = authClient.useSession();
	const [oldPassword, setOldPassword] = useState("");
	const [newPassword, setNewPassword] = useState("");
	const [repeat, setRepeat] = useState("");
	const [revokeOthers, setRevokeOthers] = useState(false);
	const writer = useWriter();
	const sessions = useQuery({
		queryKey: ["context", current?.user.id, "human", "sessions"],
		queryFn: async () =>
			authSuccess(await authClient.listSessions()).data ?? [],
		retry: false,
	});
	const accounts = useQuery({
		queryKey: ["context", current?.user.id, "human", "accounts"],
		queryFn: async () =>
			authSuccess(await authClient.listAccounts()).data ?? [],
		retry: false,
	});
	const credentialAccount =
		accounts.data?.some((account) => account.providerId === "credential") ===
		true;
	return (
		<Page
			title="安全与会话"
			subtitle="密码和会话使用 Better Auth 的真实接口。保留当前会话，不用本机确认码代替账户安全。"
		>
			<AccountSection>
				<Panel title="修改密码">
					<QueryState pending={accounts.isPending} error={accounts.error}>
						{credentialAccount ? (
							<div className="ctx-stack">
								<Field label="当前密码">
									<Input
										aria-label="当前密码"
										type="password"
										autoComplete="current-password"
										value={oldPassword}
										onChange={(event) => setOldPassword(event.target.value)}
									/>
								</Field>
								<Field label="新密码（至少 8 位）">
									<Input
										aria-label="新密码"
										type="password"
										autoComplete="new-password"
										value={newPassword}
										onChange={(event) => setNewPassword(event.target.value)}
									/>
								</Field>
								<Field label="再次输入新密码">
									<Input
										aria-label="确认新密码"
										type="password"
										autoComplete="new-password"
										value={repeat}
										onChange={(event) => setRepeat(event.target.value)}
									/>
								</Field>
								<Check checked={revokeOthers} onChange={setRevokeOthers}>
									修改后撤销其他会话（保留当前）
								</Check>
								<ConfirmButton
									label="提交密码变更"
									disabled={writer.pending}
									diff={
										<Notice>
											当前密码 → 新密码（不显示原文）；
											{revokeOthers ? "撤销其他会话，保留当前" : "保留现有会话"}
											。
										</Notice>
									}
									onConfirm={() =>
										writer.run(async () => {
											if (
												newPassword.length < 8 ||
												newPassword !== repeat ||
												!oldPassword
											)
												throw new Error(
													"请提供当前密码及至少 8 位一致的新密码",
												);
											const previous = oldPassword;
											const next = newPassword;
											setOldPassword("");
											setNewPassword("");
											setRepeat("");
											const result = authSuccess(
												await authClient.changePassword({
													currentPassword: previous,
													newPassword: next,
													revokeOtherSessions: revokeOthers,
												}),
											);
											await sessions.refetch();
											return result;
										}, "密码已修改")
									}
								/>
							</div>
						) : (
							<Notice>当前账户未绑定密码登录，不能使用修改密码接口。</Notice>
						)}
					</QueryState>
				</Panel>
				<Panel
					title="登录会话"
					description="会话 token 仅在撤销接口内使用，不显示或保存到本地存储。"
				>
					<QueryState pending={sessions.isPending} error={sessions.error}>
						<div className="ctx-table-wrap">
							<table className="ctx-table">
								<thead>
									<tr>
										<th>会话</th>
										<th>设备 / IP</th>
										<th>创建 / 到期</th>
										<th>操作</th>
									</tr>
								</thead>
								<tbody>
									{sessions.data?.map((session) => {
										const isCurrent = session.token === current?.session.token;
										return (
											<tr key={session.id}>
												<td>
													{isCurrent ? (
														<Badge>当前会话 · 保留</Badge>
													) : (
														session.id
													)}
												</td>
												<td>
													{session.userAgent ?? "未提供设备"}
													<p className="ctx-muted">
														{session.ipAddress ?? "未提供 IP"}
													</p>
												</td>
												<td>
													{time(new Date(session.createdAt).getTime())}
													<br />
													{time(new Date(session.expiresAt).getTime())}
												</td>
												<td>
													<ConfirmButton
														label="撤销此会话"
														danger
														disabled={
															writer.pending || !current?.session || isCurrent
														}
														diff={
															<Notice danger>
																会话 {session.id}：有效 → 撤销；当前会话保留。
															</Notice>
														}
														onConfirm={() =>
															writer.run(async () => {
																const result = authSuccess(
																	await authClient.revokeSession({
																		token: session.token,
																	}),
																);
																await sessions.refetch();
																return result;
															})
														}
													/>
												</td>
											</tr>
										);
									})}
								</tbody>
							</table>
						</div>
						{!sessions.data?.length && <Empty />}
						<ConfirmButton
							label="撤销其他所有会话"
							danger
							disabled={writer.pending || !current?.session}
							diff={
								<Notice danger>除当前会话外，其他登录会话全部失效。</Notice>
							}
							onConfirm={() =>
								writer.run(async () => {
									const result = authSuccess(
										await authClient.revokeOtherSessions(),
									);
									await sessions.refetch();
									return result;
								})
							}
						/>
					</QueryState>
				</Panel>
				<Panel title="删除账户">
					<Notice>
						当前服务器未提供已启用的账户删除能力声明。此处不提供删除按钮，不会显示假成功。
					</Notice>
				</Panel>
				{writer.error && <Notice danger>{writer.error}</Notice>}
			</AccountSection>
		</Page>
	);
}
