import { Button } from "@ctxmoor/ui/components/button";
import { Input } from "@ctxmoor/ui/components/input";
import { Label } from "@ctxmoor/ui/components/label";
import { StatusPill } from "@ctxmoor/ui/components/status-pill";
import { createFileRoute } from "@tanstack/react-router";
import {
	Bell,
	Building2,
	MessageSquare,
	Pause,
	Play,
	RefreshCw,
	Send,
	ShieldCheck,
	Trash2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import {
	detectImClients,
	fetchImChannels,
	type ImChannelDto,
	type ImDetection,
	type ImProvider,
	removeImChannel,
	saveImChannel,
	setImChannelStatus,
	testImChannel,
} from "@/features/context/daemon-client";
import {
	PageHeader,
	Panel,
	ScanStrip,
	ScreenEmpty,
	ScreenError,
} from "@/features/context/ui";

export const Route = createFileRoute("/context/im")({
	component: ImScreen,
});

interface FieldDef {
	key: string;
	label: string;
	placeholder?: string;
	hint?: string;
	required?: boolean;
}

interface ProviderMeta {
	vendor: string;
	label: string;
	icon: typeof MessageSquare;
	accent: string;
	note: string;
	config: FieldDef[];
	secrets: FieldDef[];
}

const PROVIDERS: Record<ImProvider, ProviderMeta> = {
	wechat_official: {
		vendor: "微信",
		label: "公众号",
		icon: MessageSquare,
		accent:
			"border-emerald-400/30 bg-emerald-400/10 text-emerald-700 dark:text-emerald-300",
		note: "公众号官方接口：读取会话与基础消息，需在微信公众平台开启服务器配置。",
		config: [
			{
				key: "appId",
				label: "AppID",
				placeholder: "wx 开头的公众号 AppID",
				required: true,
			},
		],
		secrets: [
			{
				key: "appSecret",
				label: "AppSecret",
				placeholder: "写入 macOS Keychain，不落库",
				required: true,
			},
			{
				key: "token",
				label: "服务器 Token（可选）",
				placeholder: "消息回调校验用",
			},
			{
				key: "encodingAesKey",
				label: "EncodingAESKey（可选）",
				placeholder: "安全模式消息加解密",
			},
		],
	},
	wechat_work: {
		vendor: "微信",
		label: "企业微信",
		icon: Building2,
		accent: "border-sky-400/30 bg-sky-400/10 text-sky-700 dark:text-sky-300",
		note: "企业微信官方接口：按 corpId + 应用 Secret 获取 access_token，读取应用消息。",
		config: [
			{
				key: "corpId",
				label: "CorpID",
				placeholder: "企业微信管理后台的企业 ID",
				required: true,
			},
			{
				key: "agentId",
				label: "AgentId（可选）",
				placeholder: "自建应用的 AgentId",
			},
		],
		secrets: [
			{
				key: "corpSecret",
				label: "CorpSecret",
				placeholder: "写入 macOS Keychain，不落库",
				required: true,
			},
			{
				key: "token",
				label: "Token（可选）",
				placeholder: "接收消息服务器配置",
			},
			{
				key: "encodingAesKey",
				label: "EncodingAESKey（可选）",
				placeholder: "安全模式消息加解密",
			},
		],
	},
	dingtalk: {
		vendor: "钉钉",
		label: "钉钉",
		icon: Bell,
		accent:
			"border-blue-400/30 bg-blue-400/10 text-blue-700 dark:text-blue-300",
		note: "钉钉开放平台：AppKey + AppSecret 换取 access_token；机器人、日历等能力再按需授权。",
		config: [
			{
				key: "appKey",
				label: "AppKey / Client ID",
				placeholder: "钉钉开放平台应用凭据",
				required: true,
			},
			{
				key: "robotCode",
				label: "机器人 RobotCode（可选）",
				placeholder: "机器人消息接收用",
			},
			{
				key: "webhook",
				label: "群机器人 Webhook（可选）",
				placeholder: "https://oapi.dingtalk.com/robot/send?access_token=…",
			},
		],
		secrets: [
			{
				key: "appSecret",
				label: "AppSecret",
				placeholder: "写入 macOS Keychain，不落库",
				required: true,
			},
			{
				key: "signSecret",
				label: "机器人加签 Secret（可选）",
				placeholder: "Webhook 安全设置中的加签密钥",
			},
		],
	},
	feishu: {
		vendor: "飞书",
		label: "飞书",
		icon: Send,
		accent:
			"border-indigo-400/30 bg-indigo-400/10 text-indigo-700 dark:text-indigo-300",
		note: "飞书开放平台：App ID + App Secret 换取 tenant_access_token，按应用权限读取消息与日历。",
		config: [
			{
				key: "appId",
				label: "App ID",
				placeholder: "cli_ 开头的应用 ID",
				required: true,
			},
		],
		secrets: [
			{
				key: "appSecret",
				label: "App Secret",
				placeholder: "写入 macOS Keychain，不落库",
				required: true,
			},
			{
				key: "verificationToken",
				label: "Verification Token（可选）",
				placeholder: "事件订阅校验",
			},
			{
				key: "encryptKey",
				label: "Encrypt Key（可选）",
				placeholder: "事件加密密钥",
			},
		],
	},
};

const PROVIDER_ORDER: ImProvider[] = [
	"wechat_official",
	"wechat_work",
	"dingtalk",
	"feishu",
];

const STATUS_TONE = {
	active: "healthy",
	paused: "neutral",
	error: "risk",
} as const;

function formatTime(timestamp: number | null): string {
	if (!timestamp) {
		return "未测试";
	}
	return new Date(timestamp).toLocaleString("zh-CN", {
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
	});
}

function emptyValues(): Record<string, string> {
	return {};
}

function ImScreen() {
	const [channels, setChannels] = useState<ImChannelDto[] | null>(null);
	const [detections, setDetections] = useState<ImDetection[]>([]);
	const [loadError, setLoadError] = useState<Error | null>(null);
	const [provider, setProvider] = useState<ImProvider>("dingtalk");
	const [editingId, setEditingId] = useState<string | null>(null);
	const [name, setName] = useState("");
	const [values, setValues] = useState<Record<string, string>>(emptyValues);
	const [busyKey, setBusyKey] = useState<string | null>(null);
	const [formError, setFormError] = useState<string | null>(null);
	const [confirmId, setConfirmId] = useState<string | null>(null);

	const meta = PROVIDERS[provider];
	const editing = useMemo(
		() => channels?.find((channel) => channel.id === editingId) ?? null,
		[channels, editingId],
	);

	const load = useCallback(async () => {
		try {
			const [nextChannels, nextDetections] = await Promise.all([
				fetchImChannels(),
				detectImClients().catch(() => []),
			]);
			setChannels(nextChannels);
			setDetections(nextDetections);
			setLoadError(null);
		} catch (cause) {
			setLoadError(cause instanceof Error ? cause : new Error(String(cause)));
		}
	}, []);

	useEffect(() => {
		void load();
	}, [load]);

	const switchProvider = (next: ImProvider) => {
		setProvider(next);
		setEditingId(null);
		const detection = detections.find(
			(item) => item.provider === next && item.installed,
		);
		setName(
			detection
				? `${detection.label}${PROVIDERS[next].label === detection.label ? "" : ` · ${PROVIDERS[next].label}`}`
				: "",
		);
		setValues(emptyValues());
		setFormError(null);
	};

	const startEdit = (channel: ImChannelDto) => {
		setProvider(channel.provider);
		setEditingId(channel.id);
		setName(channel.name);
		const next: Record<string, string> = {};
		for (const field of PROVIDERS[channel.provider].config) {
			const value = channel.config[field.key];
			if (typeof value === "string") {
				next[field.key] = value;
			}
		}
		setValues(next);
		setFormError(null);
	};

	const resetForm = () => {
		setEditingId(null);
		setName("");
		setValues(emptyValues());
		setFormError(null);
	};

	const collect = () => {
		const config: Record<string, string> = {};
		for (const field of meta.config) {
			const value = (values[field.key] ?? "").trim();
			if (!value && field.required) {
				throw new Error(`请填写 ${field.label}`);
			}
			if (value) {
				config[field.key] = value;
			}
		}
		const secrets: Record<string, string> = {};
		for (const field of meta.secrets) {
			const value = (values[field.key] ?? "").trim();
			if (!value && field.required && !editing) {
				throw new Error(`首次接入需要填写 ${field.label}`);
			}
			if (value) {
				secrets[field.key] = value;
			}
		}
		if (!name.trim()) {
			throw new Error("请填写接入名称");
		}
		return { config, secrets };
	};

	const save = async (thenTest: boolean) => {
		setBusyKey("save");
		setFormError(null);
		try {
			const { config, secrets } = collect();
			const saved = await saveImChannel({
				id: editingId ?? undefined,
				provider,
				name: name.trim(),
				config,
				secrets: Object.keys(secrets).length > 0 ? secrets : undefined,
			});
			setEditingId(saved.id);
			setValues((current) => {
				const next = { ...current };
				for (const field of meta.secrets) {
					delete next[field.key];
				}
				return next;
			});
			if (thenTest) {
				const result = await testImChannel(saved.id);
				if (result.ok) {
					toast.success(result.message);
				} else {
					toast.error(result.message);
				}
			} else {
				toast.success("已保存");
			}
			await load();
		} catch (cause) {
			const message = cause instanceof Error ? cause.message : String(cause);
			setFormError(message);
			toast.error(message);
		} finally {
			setBusyKey(null);
		}
	};

	const runTest = async (channel: ImChannelDto) => {
		setBusyKey(`test-${channel.id}`);
		try {
			const result = await testImChannel(channel.id);
			if (result.ok) {
				toast.success(result.message);
			} else {
				toast.error(result.message);
			}
			await load();
		} catch (cause) {
			toast.error(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusyKey(null);
		}
	};

	const toggle = async (channel: ImChannelDto) => {
		setBusyKey(`toggle-${channel.id}`);
		try {
			await setImChannelStatus(
				channel.id,
				channel.status === "active" ? "paused" : "active",
			);
			await load();
		} catch (cause) {
			toast.error(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusyKey(null);
		}
	};

	const remove = async (channel: ImChannelDto) => {
		setBusyKey(`remove-${channel.id}`);
		try {
			await removeImChannel(channel.id);
			if (editingId === channel.id) {
				resetForm();
			}
			setConfirmId(null);
			await load();
			toast.success("已删除");
		} catch (cause) {
			toast.error(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusyKey(null);
		}
	};

	if (loadError && !channels) {
		return <ScreenError error={loadError} onRetry={() => void load()} />;
	}

	const grouped = PROVIDER_ORDER.map((id) => ({
		id,
		meta: PROVIDERS[id],
		items: (channels ?? []).filter((channel) => channel.provider === id),
	}));

	return (
		<div className="space-y-5">
			<PageHeader
				tone="cyan"
				eyebrow="Connect · IM 接入"
				title="IM 接入"
				description="每家 IM 的开放平台凭据与能力都不同，按以下四类分别接入。AppSecret 等只写入 macOS Keychain，daemon 仅保存句柄。"
				actions={
					<Button
						variant="outline"
						size="sm"
						onClick={() => void load()}
						disabled={busyKey !== null}
					>
						<RefreshCw className="size-3.5" />
						重新检测
					</Button>
				}
			/>

			<ScanStrip
				items={[
					{
						tone: detections.some((item) => item.installed) ? "green" : "slate",
						title: `检测到 ${detections.filter((item) => item.installed).length} 个 IM 客户端`,
						sub: "只读安装与版本元数据，不读取聊天内容",
					},
					{
						tone: channels && channels.length > 0 ? "green" : "slate",
						title: `已接入 ${channels?.length ?? 0} 个渠道`,
						sub: "状态取自最近一次真实连接测试",
					},
					{
						tone: "green",
						title: "凭据只进 Keychain",
						sub: "AppSecret 不落库、不回显",
					},
					{
						tone: "cyan",
						title: "登录态需在客户端确认",
						sub: "检测不读取登录凭据",
					},
				]}
			/>

			<Panel
				kicker="Detected clients"
				title="本机 IM 客户端"
				description="点击卡片切换到对应厂商的接入表单；检测到客户端时自动预填接入名称。"
				badge={
					<StatusPill tone="syncing">
						{detections.filter((item) => item.installed).length} 已安装
					</StatusPill>
				}
			>
				<div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
					{PROVIDER_ORDER.map((id) => {
						const item = PROVIDERS[id];
						const Icon = item.icon;
						const detection = detections.find((entry) => entry.provider === id);
						const connected = (channels ?? []).filter(
							(channel) => channel.provider === id,
						).length;
						const active = provider === id && !editingId;
						return (
							<button
								key={id}
								type="button"
								onClick={() => switchProvider(id)}
								className={`rounded-lg border p-2.5 text-left transition-colors ${
									active
										? item.accent
										: "border-border/60 hover:bg-muted/40"
								}`}
							>
								<div className="flex items-center gap-2">
									<Icon className="size-3.5" />
									<span className="min-w-0 flex-1 truncate text-[12px] font-medium">
										{item.vendor === item.label
											? item.vendor
											: `${item.vendor} · ${item.label}`}
									</span>
									<StatusPill
										tone={
											connected > 0
												? "healthy"
												: detection?.installed
													? "attention"
													: "neutral"
										}
									>
										{connected > 0
											? `已接入 ${connected}`
											: detection?.installed
												? "待接入"
												: "未安装"}
									</StatusPill>
								</div>
								<div className="text-muted-foreground mt-1.5 text-[10.5px]">
									{detection?.installed
										? `${detection.label}${detection.version ? ` ${detection.version}` : ""} · 登录态需确认`
										: "未在本机检测到客户端"}
								</div>
								<div className="text-muted-foreground mt-0.5 truncate text-[10px]">
									{item.note.split("：")[0]}
								</div>
							</button>
						);
					})}
				</div>
			</Panel>

			<div className="grid gap-3 md:grid-cols-2">
				<div className="glass-panel rounded-lg p-4">
					<div className="flex items-center gap-2 text-[13px] font-medium">
						<ShieldCheck className="size-4 text-emerald-500" />
						凭据边界
					</div>
					<p className="text-muted-foreground mt-1 text-[12px] leading-5">
						AppSecret / CorpSecret 只进 Keychain；配置表仅保留 AppID、Webhook
						等公开字段。测试连接时会真实换取 access_token。
					</p>
				</div>
				<div className="glass-panel rounded-lg p-4">
					<div className="flex items-center gap-2 text-[13px] font-medium">
						<MessageSquare className="size-4 text-sky-500" />
						微信接入范围
					</div>
					<p className="text-muted-foreground mt-1 text-[12px] leading-5">
						一期只接公众号与企业微信官方接口。个人微信无官方
						API，不走爬取或协议号。
					</p>
				</div>
			</div>

			<div className="grid gap-5 xl:grid-cols-[1.05fr_1fr]">
				<Panel
					kicker="Configure"
					title={editing ? `编辑「${editing.name}」` : "新增接入"}
					description={meta.note}
					action={
						editing ? (
							<Button variant="ghost" size="xs" onClick={resetForm}>
								取消编辑
							</Button>
						) : null
					}
				>
					<div className="space-y-4">
						<div className="flex flex-wrap gap-2">
							{PROVIDER_ORDER.map((id) => {
								const item = PROVIDERS[id];
								const Icon = item.icon;
								const active = provider === id;
								return (
									<button
										key={id}
										type="button"
										onClick={() => switchProvider(id)}
										className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[12px] transition-colors ${
											active
												? item.accent
												: "border-border/60 text-muted-foreground hover:text-foreground"
										}`}
									>
										<Icon className="size-3.5" />
										{item.vendor === item.label
											? item.vendor
											: `${item.vendor} · ${item.label}`}
									</button>
								);
							})}
						</div>

						<div className="space-y-1.5">
							<Label htmlFor="im-name">接入名称</Label>
							<Input
								id="im-name"
								value={name}
								placeholder={`例如：${meta.vendor}${meta.label === meta.vendor ? "" : ` · ${meta.label}`}工作号`}
								onChange={(event) => setName(event.target.value)}
							/>
						</div>

						<div className="grid gap-3 sm:grid-cols-2">
							{meta.config.map((field) => (
								<div key={field.key} className="space-y-1.5">
									<Label htmlFor={`im-${field.key}`}>{field.label}</Label>
									<Input
										id={`im-${field.key}`}
										value={values[field.key] ?? ""}
										placeholder={field.placeholder}
										onChange={(event) =>
											setValues((current) => ({
												...current,
												[field.key]: event.target.value,
											}))
										}
									/>
								</div>
							))}
						</div>

						<div className="grid gap-3 sm:grid-cols-2">
							{meta.secrets.map((field) => (
								<div key={field.key} className="space-y-1.5">
									<Label htmlFor={`im-${field.key}`}>{field.label}</Label>
									<Input
										id={`im-${field.key}`}
										type="password"
										autoComplete="off"
										value={values[field.key] ?? ""}
										placeholder={
											editing && editing.hasSecret
												? "已保存，留空表示不修改"
												: field.placeholder
										}
										onChange={(event) =>
											setValues((current) => ({
												...current,
												[field.key]: event.target.value,
											}))
										}
									/>
									{field.hint ? (
										<p className="text-muted-foreground text-[11px]">
											{field.hint}
										</p>
									) : null}
								</div>
							))}
						</div>

						{formError ? (
							<p className="text-destructive text-[12px]">{formError}</p>
						) : null}

						<div className="flex flex-wrap items-center gap-2">
							<Button
								size="sm"
								disabled={busyKey !== null}
								onClick={() => void save(true)}
							>
								{busyKey === "save" ? "处理中…" : "保存并测试"}
							</Button>
							<Button
								variant="outline"
								size="sm"
								disabled={busyKey !== null}
								onClick={() => void save(false)}
							>
								仅保存
							</Button>
							<span className="text-muted-foreground text-[11px]">
								测试会调用对应开放平台的 token 接口
							</span>
						</div>
					</div>
				</Panel>

				<Panel
					kicker="Channels"
					title="已接入"
					description="按厂商分组；状态取自最近一次真实连接测试。"
					badge={
						<StatusPill tone="neutral" dot={false}>
							{channels?.length ?? 0} 个
						</StatusPill>
					}
				>
					{channels && channels.length === 0 ? (
						<ScreenEmpty
							icon={<MessageSquare className="size-5" />}
							title="尚未接入 IM"
							description="从左侧选择微信、钉钉或飞书，填入开放平台凭据后保存并测试。"
						/>
					) : (
						<div className="space-y-4">
							{grouped
								.filter((group) => group.items.length > 0)
								.map((group) => (
									<div key={group.id} className="space-y-2">
										<div className="text-muted-foreground text-[11px]">
											{group.meta.vendor === group.meta.label
												? group.meta.vendor
												: `${group.meta.vendor} · ${group.meta.label}`}
										</div>
										{group.items.map((channel) => (
											<div
												key={channel.id}
												className="border-border/60 rounded-lg border p-3"
											>
												<div className="flex flex-wrap items-center justify-between gap-2">
													<div className="flex min-w-0 items-center gap-2">
														<span className="truncate text-[13px] font-medium">
															{channel.name}
														</span>
														<StatusPill tone={STATUS_TONE[channel.status]}>
															{channel.status === "active"
																? "启用"
																: channel.status === "paused"
																	? "已暂停"
																	: "异常"}
														</StatusPill>
													</div>
													<div className="flex items-center gap-1">
														<Button
															variant="ghost"
															size="xs"
															disabled={busyKey !== null}
															onClick={() => void runTest(channel)}
														>
															<RefreshCw className="size-3" />
															测试
														</Button>
														<Button
															variant="ghost"
															size="xs"
															disabled={busyKey !== null}
															onClick={() => void toggle(channel)}
														>
															{channel.status === "active" ? (
																<>
																	<Pause className="size-3" />
																	暂停
																</>
															) : (
																<>
																	<Play className="size-3" />
																	启用
																</>
															)}
														</Button>
														<Button
															variant="ghost"
															size="xs"
															disabled={busyKey !== null}
															onClick={() => startEdit(channel)}
														>
															编辑
														</Button>
														{confirmId === channel.id ? (
															<>
																<Button
																	variant="ghost"
																	size="xs"
																	className="text-rose-500"
																	disabled={busyKey !== null}
																	onClick={() => void remove(channel)}
																>
																	确认删除
																</Button>
																<Button
																	variant="ghost"
																	size="xs"
																	onClick={() => setConfirmId(null)}
																>
																	取消
																</Button>
															</>
														) : (
															<Button
																variant="ghost"
																size="icon-xs"
																title="删除并吊销凭据"
																disabled={busyKey !== null}
																onClick={() => setConfirmId(channel.id)}
															>
																<Trash2 className="size-3 text-rose-500" />
															</Button>
														)}
													</div>
												</div>
												<div className="text-muted-foreground mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
													<span>
														最近测试：{formatTime(channel.lastTestedAt)}
														{channel.lastTestOk === null
															? ""
															: channel.lastTestOk
																? " · 成功"
																: " · 失败"}
													</span>
													<span>
														凭据：
														{channel.hasSecret
															? "Keychain 句柄已保存"
															: "未保存"}
													</span>
												</div>
												{channel.lastError ? (
													<p className="mt-1 text-[11px] text-rose-500">
														{channel.lastError}
													</p>
												) : null}
											</div>
										))}
									</div>
								))}
						</div>
					)}
				</Panel>
			</div>
		</div>
	);
}
