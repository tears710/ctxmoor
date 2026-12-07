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
import { useI18n, useLocalize } from "@/lib/i18n";

export const Route = createFileRoute("/context/im")({
	component: ImScreen,
});

const LOCAL_ZH = {
	eyebrow: "Connect · IM 接入",
	title: "IM 接入",
	description:
		"首选本地桥接：钉钉 DWS CLI、飞书 CLI、微信 Linux 容器复用本机登录态，无需开放平台应用。官方接口下沉为备选；备选渠道的 AppSecret 等只写入 macOS Keychain。",
	redetect: "重新检测",
	scanDetected: "检测到 {count} 个客户端 / 桥接",
	scanDetectedSub: "App、CLI 与 Docker 容器元数据，不读聊天内容",
	scanChannels: "已接入 {count} 个渠道",
	scanChannelsSub: "状态取自最近一次真实连接测试",
	scanZeroCred: "桥接零凭据",
	scanZeroCredSub: "桥接不存密码；官方 AppSecret 只进 Keychain",
	scanLoginState: "登录态需在客户端确认",
	scanLoginStateSub: "检测不读取登录凭据",
	clientsTitle: "本机 IM 客户端与桥接",
	clientsDesc:
		"点击卡片切换到对应渠道的接入表单；检测到 CLI 或容器时自动预填路径与容器名。",
	installedCount: "{count} 已安装",
	bridgeGroup: "本地桥接 · 首选",
	officialGroup: "官方接口 · 备选",
	policyTitle: "接入策略",
	policyDesc:
		"本地桥接优先：DWS CLI / 飞书 CLI / 微信 Linux 容器复用本机登录态，免去开放平台建应用、企业认证与回调域名。官方接口保留为备选，桥接不可用或需要组织级能力时再启用。",
	credTitle: "凭据边界",
	credDesc:
		"桥接渠道不保存任何 IM 密码，登录态留在 CLI / 容器内，daemon 只做探活；官方渠道的 AppSecret / CorpSecret 仍只进 Keychain，不落库、不回显。",
	editTitle: "编辑「{name}」",
	newChannel: "新增接入",
	cancelEdit: "取消编辑",
	fieldName: "接入名称",
	namePlaceholder: "例如：{name}工作号",
	saving: "处理中…",
	secretKeepPlaceholder: "已保存，留空表示不修改",
	saveTest: "保存并测试",
	saveOnly: "仅保存",
	testBridgeHint: "测试会在本机运行 CLI / 容器探活",
	testOfficialHint: "测试会调用对应开放平台的 token 接口",
	channelsTitle: "已接入",
	channelsDesc: "按厂商分组；状态取自最近一次真实连接测试。",
	channelCount: "{count} 个",
	emptyTitle: "尚未接入 IM",
	emptyDesc:
		"选择本地桥接（DWS CLI / 飞书 CLI / 微信 Linux 容器）或官方备选渠道，完成配置后保存并测试。",
	backupSuffix: " · 备选",
	statusActive: "启用",
	statusPaused: "已暂停",
	statusError: "异常",
	test: "测试",
	pause: "暂停",
	enable: "启用",
	edit: "编辑",
	confirmDelete: "确认删除",
	cancel: "取消",
	deleteTitle: "删除并吊销凭据",
	lastTest: "最近测试：{time}",
	testSuccess: " · 成功",
	testFail: " · 失败",
	credentialsLabel: "",
	keychainSaved: "Keychain 代号已保存",
	notSaved: "未保存",
	untested: "未测试",
	connectedCount: "已接入 {count}",
	toConnect: "待接入",
	notInstalled: "未安装",
	detectionNeedConfirm: "{label}{version} · 登录态需确认",
	noClient: "未检测到本机客户端 / 桥接",
	requiredField: "请填写 {label}",
	requiredSecret: "首次接入需要填写 {label}",
	requiredName: "请填写接入名称",
	saved: "已保存",
	deleted: "已删除",
	vendorDingtalk: "钉钉",
	vendorFeishu: "飞书",
	vendorWechat: "微信",
	vendorWechatWork: "企业微信",
	labelDwsCli: "DWS CLI",
	labelCli: "CLI",
	labelLinuxContainer: "Linux 容器",
	labelOfficialAccount: "公众号",
	labelWechatWork: "企业微信",
	labelDingtalk: "钉钉",
	labelFeishu: "飞书",
	noteDwsCli:
		"本地桥接（推荐）：复用本机已登录的钉钉 DWS CLI，无需在开放平台创建应用。测试会运行 dws auth status 校验登录态与 token。",
	noteFeishuCli:
		"本地桥接（推荐）：飞书官方 lark-cli，OAuth 登录、凭证存 macOS 钥匙串，无需开放平台应用。安装：npx @larksuite/cli@latest install。测试会运行 lark-cli auth status 校验登录态。",
	noteWechatLinux:
		"本地桥接（推荐）：对接 Docker 中运行的微信 Linux 版客户端，登录态在客户端内维护。测试会检查容器运行状态。",
	noteWechatOfficial:
		"公众号官方接口（备选）：读取会话与基础消息，需在微信公众平台开启服务器配置。",
	noteWechatWork:
		"企业微信官方接口（备选）：按 corpId + 应用 Secret 获取 access_token，读取应用消息。",
	noteDingtalk:
		"钉钉开放平台（备选）：AppKey + AppSecret 换取 access_token；机器人、日历等能力再按需授权。",
	noteFeishu:
		"飞书开放平台（备选）：App ID + App Secret 换取 tenant_access_token，按应用权限读取消息与日历。",
	fieldCliPathLabel: "CLI 路径（可选）",
	fieldCliPathPlaceholder: "默认从 PATH 与 Qoder 插件目录解析",
	fieldCliPathHint: "检测到本机 DWS CLI 时会自动填入",
	fieldCommandLabel: "CLI 命令（可选）",
	fieldCommandPlaceholder: "默认 lark-cli",
	fieldCommandHint: "检测到本机 lark-cli 时会自动填入",
	fieldContainerLabel: "容器名称",
	fieldContainerPlaceholder: "如 wechat-linux",
	fieldContainerHint: "检测到名称含 wechat 的容器时会自动填入",
	fieldWxAppIdLabel: "AppID",
	fieldWxAppIdPlaceholder: "wx 开头的公众号 AppID",
	secretAppSecretLabel: "AppSecret",
	secretKeychainPlaceholder: "写入 macOS Keychain，不落库",
	fieldServerTokenLabel: "服务器 Token（可选）",
	fieldServerTokenPlaceholder: "消息回调校验用",
	fieldAesKeyLabel: "EncodingAESKey（可选）",
	fieldAesKeyPlaceholder: "安全模式消息加解密",
	fieldCorpIdLabel: "CorpID",
	fieldCorpIdPlaceholder: "企业微信管理后台的企业 ID",
	fieldAgentIdLabel: "AgentId（可选）",
	fieldAgentIdPlaceholder: "自建应用的 AgentId",
	secretCorpSecretLabel: "CorpSecret",
	fieldTokenLabel: "Token（可选）",
	fieldTokenPlaceholder: "接收消息服务器配置",
	fieldAppKeyLabel: "AppKey / Client ID",
	fieldAppKeyPlaceholder: "钉钉开放平台应用凭据",
	fieldRobotLabel: "机器人 RobotCode（可选）",
	fieldRobotPlaceholder: "机器人消息接收用",
	fieldWebhookLabel: "群机器人 Webhook（可选）",
	fieldWebhookPlaceholder:
		"https://oapi.dingtalk.com/robot/send?access_token=…",
	secretSignLabel: "机器人加签 Secret（可选）",
	secretSignPlaceholder: "Webhook 安全设置中的加签密钥",
	fieldFeishuAppIdLabel: "App ID",
	fieldFeishuAppIdPlaceholder: "cli_ 开头的应用 ID",
	secretFeishuAppSecretLabel: "App Secret",
	fieldVerificationLabel: "Verification Token（可选）",
	fieldVerificationPlaceholder: "事件订阅校验",
	fieldEncryptLabel: "Encrypt Key（可选）",
	fieldEncryptPlaceholder: "事件加密密钥",
} as const;

const LOCAL_EN: { [K in keyof typeof LOCAL_ZH]: string } = {
	eyebrow: "Connect · IM",
	title: "IM connections",
	description:
		"Local bridges first: DingTalk DWS CLI, Feishu CLI and the WeChat Linux container reuse local sign-in state without an open-platform app. Official APIs are fallbacks; fallback AppSecrets are written only to the macOS Keychain.",
	redetect: "Redetect",
	scanDetected: "{count} clients / bridges detected",
	scanDetectedSub:
		"App, CLI and Docker container metadata; chat content is not read",
	scanChannels: "{count} channels connected",
	scanChannelsSub: "Status comes from the latest real connection test",
	scanZeroCred: "Zero-credential bridges",
	scanZeroCredSub:
		"Bridges store no passwords; official AppSecrets go only to the Keychain",
	scanLoginState: "Sign-in state confirmed in the client",
	scanLoginStateSub: "Detection does not read sign-in credentials",
	clientsTitle: "Local IM clients & bridges",
	clientsDesc:
		"Click a card to switch to that channel's form; detected CLIs or containers prefill the path and container name.",
	installedCount: "{count} installed",
	bridgeGroup: "Local bridges · preferred",
	officialGroup: "Official APIs · fallback",
	policyTitle: "Connection policy",
	policyDesc:
		"Local bridges first: DWS CLI / Feishu CLI / WeChat Linux container reuse local sign-in state and avoid open-platform apps, enterprise verification and callback domains. Official APIs remain as fallback, enabled when bridges are unavailable or org-level capabilities are needed.",
	credTitle: "Credential boundary",
	credDesc:
		"Bridge channels store no IM passwords; sign-in state stays in the CLI / container and the daemon only probes it. Official channels' AppSecret / CorpSecret still go only to the Keychain, never persisted or echoed.",
	editTitle: "Edit “{name}”",
	newChannel: "New connection",
	cancelEdit: "Cancel edit",
	fieldName: "Connection name",
	namePlaceholder: "e.g. {name} work account",
	saving: "Processing…",
	secretKeepPlaceholder: "Saved; leave blank to keep",
	saveTest: "Save & test",
	saveOnly: "Save only",
	testBridgeHint: "The test runs a local CLI / container probe",
	testOfficialHint: "The test calls the platform's token endpoint",
	channelsTitle: "Connected",
	channelsDesc:
		"Grouped by vendor; status comes from the latest real connection test.",
	channelCount: "{count}",
	emptyTitle: "No IM connected yet",
	emptyDesc:
		"Pick a local bridge (DWS CLI / Feishu CLI / WeChat Linux container) or an official fallback, then save and test.",
	backupSuffix: " · fallback",
	statusActive: "Active",
	statusPaused: "Paused",
	statusError: "Error",
	test: "Test",
	pause: "Pause",
	enable: "Enable",
	edit: "Edit",
	confirmDelete: "Confirm delete",
	cancel: "Cancel",
	deleteTitle: "Delete and revoke credentials",
	lastTest: "Last test: {time}",
	testSuccess: " · success",
	testFail: " · failed",
	credentialsLabel: "Credentials: ",
	keychainSaved: "Keychain alias saved",
	notSaved: "Not saved",
	untested: "Not tested",
	connectedCount: "{count} connected",
	toConnect: "To connect",
	notInstalled: "Not installed",
	detectionNeedConfirm: "{label}{version} · confirm sign-in state",
	noClient: "No local client / bridge detected",
	requiredField: "Please fill {label}",
	requiredSecret: "First-time connection requires {label}",
	requiredName: "Please enter a connection name",
	saved: "Saved",
	deleted: "Deleted",
	vendorDingtalk: "DingTalk",
	vendorFeishu: "Feishu",
	vendorWechat: "WeChat",
	vendorWechatWork: "WeCom",
	labelDwsCli: "DWS CLI",
	labelCli: "CLI",
	labelLinuxContainer: "Linux container",
	labelOfficialAccount: "Official account",
	labelWechatWork: "WeCom",
	labelDingtalk: "DingTalk",
	labelFeishu: "Feishu",
	noteDwsCli:
		"Local bridge (recommended): reuses the signed-in DingTalk DWS CLI and needs no open-platform app. The test runs dws auth status to verify sign-in and token.",
	noteFeishuCli:
		"Local bridge (recommended): Feishu's official lark-cli, OAuth login, credentials in the macOS keychain, no open-platform app. Install: npx @larksuite/cli@latest install. The test runs lark-cli auth status.",
	noteWechatLinux:
		"Local bridge (recommended): connects to the WeChat Linux client running in Docker; sign-in state is maintained in the client. The test checks the container status.",
	noteWechatOfficial:
		"Official account API (fallback): reads conversations and basic messages; requires server configuration in the WeChat Official Accounts platform.",
	noteWechatWork:
		"WeCom official API (fallback): obtains an access_token from corpId + app Secret and reads app messages.",
	noteDingtalk:
		"DingTalk open platform (fallback): AppKey + AppSecret for an access_token; robots, calendar and other capabilities are granted as needed.",
	noteFeishu:
		"Feishu open platform (fallback): App ID + App Secret for a tenant_access_token; reads messages and calendar by app permission.",
	fieldCliPathLabel: "CLI path (optional)",
	fieldCliPathPlaceholder:
		"Resolved from PATH and the Qoder plugin directory by default",
	fieldCliPathHint: "Auto-filled when a local DWS CLI is detected",
	fieldCommandLabel: "CLI command (optional)",
	fieldCommandPlaceholder: "Default lark-cli",
	fieldCommandHint: "Auto-filled when a local lark-cli is detected",
	fieldContainerLabel: "Container name",
	fieldContainerPlaceholder: "e.g. wechat-linux",
	fieldContainerHint:
		"Auto-filled when a container whose name contains wechat is detected",
	fieldWxAppIdLabel: "AppID",
	fieldWxAppIdPlaceholder: "Official account AppID starting with wx",
	secretAppSecretLabel: "AppSecret",
	secretKeychainPlaceholder: "Written to the macOS Keychain, never persisted",
	fieldServerTokenLabel: "Server token (optional)",
	fieldServerTokenPlaceholder: "Used to verify message callbacks",
	fieldAesKeyLabel: "EncodingAESKey (optional)",
	fieldAesKeyPlaceholder: "Encrypt/decrypt messages in safe mode",
	fieldCorpIdLabel: "CorpID",
	fieldCorpIdPlaceholder: "Enterprise ID from the WeCom admin console",
	fieldAgentIdLabel: "AgentId (optional)",
	fieldAgentIdPlaceholder: "AgentId of a custom app",
	secretCorpSecretLabel: "CorpSecret",
	fieldTokenLabel: "Token (optional)",
	fieldTokenPlaceholder: "Receiving server configuration",
	fieldAppKeyLabel: "AppKey / Client ID",
	fieldAppKeyPlaceholder: "DingTalk open platform app credentials",
	fieldRobotLabel: "Robot RobotCode (optional)",
	fieldRobotPlaceholder: "For receiving robot messages",
	fieldWebhookLabel: "Group robot Webhook (optional)",
	fieldWebhookPlaceholder:
		"https://oapi.dingtalk.com/robot/send?access_token=…",
	secretSignLabel: "Robot sign Secret (optional)",
	secretSignPlaceholder: "Signing key from the Webhook security settings",
	fieldFeishuAppIdLabel: "App ID",
	fieldFeishuAppIdPlaceholder: "App ID starting with cli_",
	secretFeishuAppSecretLabel: "App Secret",
	fieldVerificationLabel: "Verification Token (optional)",
	fieldVerificationPlaceholder: "Event subscription verification",
	fieldEncryptLabel: "Encrypt Key (optional)",
	fieldEncryptPlaceholder: "Event encryption key",
};

type TextKey = keyof typeof LOCAL_ZH;

interface FieldDef {
	key: string;
	labelKey: TextKey;
	placeholderKey?: TextKey;
	hintKey?: TextKey;
	required?: boolean;
}

interface ProviderMeta {
	vendorKey: TextKey;
	labelKey: TextKey;
	hideLabel?: boolean;
	icon: typeof MessageSquare;
	accent: string;
	noteKey: TextKey;
	tier: "bridge" | "official";
	config: FieldDef[];
	secrets: FieldDef[];
}

const PROVIDERS: Record<ImProvider, ProviderMeta> = {
	dingtalk_dws: {
		vendorKey: "vendorDingtalk",
		labelKey: "labelDwsCli",
		icon: Bell,
		accent:
			"border-blue-400/30 bg-blue-400/10 text-blue-700 dark:text-blue-300",
		tier: "bridge",
		noteKey: "noteDwsCli",
		config: [
			{
				key: "cliPath",
				labelKey: "fieldCliPathLabel",
				placeholderKey: "fieldCliPathPlaceholder",
				hintKey: "fieldCliPathHint",
			},
		],
		secrets: [],
	},
	feishu_cli: {
		vendorKey: "vendorFeishu",
		labelKey: "labelCli",
		icon: Send,
		accent:
			"border-indigo-400/30 bg-indigo-400/10 text-indigo-700 dark:text-indigo-300",
		tier: "bridge",
		noteKey: "noteFeishuCli",
		config: [
			{
				key: "command",
				labelKey: "fieldCommandLabel",
				placeholderKey: "fieldCommandPlaceholder",
				hintKey: "fieldCommandHint",
			},
		],
		secrets: [],
	},
	wechat_linux: {
		vendorKey: "vendorWechat",
		labelKey: "labelLinuxContainer",
		icon: MessageSquare,
		accent:
			"border-emerald-400/30 bg-emerald-400/10 text-emerald-700 dark:text-emerald-300",
		tier: "bridge",
		noteKey: "noteWechatLinux",
		config: [
			{
				key: "container",
				labelKey: "fieldContainerLabel",
				placeholderKey: "fieldContainerPlaceholder",
				required: true,
				hintKey: "fieldContainerHint",
			},
		],
		secrets: [],
	},
	wechat_official: {
		vendorKey: "vendorWechat",
		labelKey: "labelOfficialAccount",
		icon: MessageSquare,
		accent:
			"border-emerald-400/30 bg-emerald-400/10 text-emerald-700 dark:text-emerald-300",
		tier: "official",
		noteKey: "noteWechatOfficial",
		config: [
			{
				key: "appId",
				labelKey: "fieldWxAppIdLabel",
				placeholderKey: "fieldWxAppIdPlaceholder",
				required: true,
			},
		],
		secrets: [
			{
				key: "appSecret",
				labelKey: "secretAppSecretLabel",
				placeholderKey: "secretKeychainPlaceholder",
				required: true,
			},
			{
				key: "token",
				labelKey: "fieldServerTokenLabel",
				placeholderKey: "fieldServerTokenPlaceholder",
			},
			{
				key: "encodingAesKey",
				labelKey: "fieldAesKeyLabel",
				placeholderKey: "fieldAesKeyPlaceholder",
			},
		],
	},
	wechat_work: {
		vendorKey: "vendorWechatWork",
		labelKey: "labelWechatWork",
		hideLabel: true,
		icon: Building2,
		accent: "border-sky-400/30 bg-sky-400/10 text-sky-700 dark:text-sky-300",
		tier: "official",
		noteKey: "noteWechatWork",
		config: [
			{
				key: "corpId",
				labelKey: "fieldCorpIdLabel",
				placeholderKey: "fieldCorpIdPlaceholder",
				required: true,
			},
			{
				key: "agentId",
				labelKey: "fieldAgentIdLabel",
				placeholderKey: "fieldAgentIdPlaceholder",
			},
		],
		secrets: [
			{
				key: "corpSecret",
				labelKey: "secretCorpSecretLabel",
				placeholderKey: "secretKeychainPlaceholder",
				required: true,
			},
			{
				key: "token",
				labelKey: "fieldTokenLabel",
				placeholderKey: "fieldTokenPlaceholder",
			},
			{
				key: "encodingAesKey",
				labelKey: "fieldAesKeyLabel",
				placeholderKey: "fieldAesKeyPlaceholder",
			},
		],
	},
	dingtalk: {
		vendorKey: "vendorDingtalk",
		labelKey: "labelDingtalk",
		hideLabel: true,
		icon: Bell,
		accent:
			"border-blue-400/30 bg-blue-400/10 text-blue-700 dark:text-blue-300",
		tier: "official",
		noteKey: "noteDingtalk",
		config: [
			{
				key: "appKey",
				labelKey: "fieldAppKeyLabel",
				placeholderKey: "fieldAppKeyPlaceholder",
				required: true,
			},
			{
				key: "robotCode",
				labelKey: "fieldRobotLabel",
				placeholderKey: "fieldRobotPlaceholder",
			},
			{
				key: "webhook",
				labelKey: "fieldWebhookLabel",
				placeholderKey: "fieldWebhookPlaceholder",
			},
		],
		secrets: [
			{
				key: "appSecret",
				labelKey: "secretAppSecretLabel",
				placeholderKey: "secretKeychainPlaceholder",
				required: true,
			},
			{
				key: "signSecret",
				labelKey: "secretSignLabel",
				placeholderKey: "secretSignPlaceholder",
			},
		],
	},
	feishu: {
		vendorKey: "vendorFeishu",
		labelKey: "labelFeishu",
		hideLabel: true,
		icon: Send,
		accent:
			"border-indigo-400/30 bg-indigo-400/10 text-indigo-700 dark:text-indigo-300",
		tier: "official",
		noteKey: "noteFeishu",
		config: [
			{
				key: "appId",
				labelKey: "fieldFeishuAppIdLabel",
				placeholderKey: "fieldFeishuAppIdPlaceholder",
				required: true,
			},
		],
		secrets: [
			{
				key: "appSecret",
				labelKey: "secretFeishuAppSecretLabel",
				placeholderKey: "secretKeychainPlaceholder",
				required: true,
			},
			{
				key: "verificationToken",
				labelKey: "fieldVerificationLabel",
				placeholderKey: "fieldVerificationPlaceholder",
			},
			{
				key: "encryptKey",
				labelKey: "fieldEncryptLabel",
				placeholderKey: "fieldEncryptPlaceholder",
			},
		],
	},
};

const PROVIDER_ORDER: ImProvider[] = [
	"dingtalk_dws",
	"feishu_cli",
	"wechat_linux",
	"wechat_official",
	"wechat_work",
	"dingtalk",
	"feishu",
];

const BRIDGE_ORDER = PROVIDER_ORDER.filter(
	(id) => PROVIDERS[id].tier === "bridge",
);

const OFFICIAL_ORDER = PROVIDER_ORDER.filter(
	(id) => PROVIDERS[id].tier === "official",
);

/** Bridge providers prefill one config field from the detection result. */
const DETECTED_CONFIG_KEY: Partial<Record<ImProvider, string>> = {
	dingtalk_dws: "cliPath",
	feishu_cli: "command",
	wechat_linux: "container",
};

const STATUS_TONE = {
	active: "healthy",
	paused: "neutral",
	error: "risk",
} as const;

function formatTime(timestamp: number, locale: string): string {
	return new Date(timestamp).toLocaleString(locale, {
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
	const t = useLocalize(LOCAL_ZH, LOCAL_EN);
	const { locale } = useI18n();
	const [channels, setChannels] = useState<ImChannelDto[] | null>(null);
	const [detections, setDetections] = useState<ImDetection[]>([]);
	const [loadError, setLoadError] = useState<Error | null>(null);
	const [provider, setProvider] = useState<ImProvider>("dingtalk_dws");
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
		const configKey = DETECTED_CONFIG_KEY[next];
		setName(detection ? detection.label : "");
		setValues(
			detection?.path && configKey
				? { [configKey]: detection.path }
				: emptyValues(),
		);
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
				throw new Error(t("requiredField", { label: t(field.labelKey) }));
			}
			if (value) {
				config[field.key] = value;
			}
		}
		const secrets: Record<string, string> = {};
		for (const field of meta.secrets) {
			const value = (values[field.key] ?? "").trim();
			if (!value && field.required && !editing) {
				throw new Error(t("requiredSecret", { label: t(field.labelKey) }));
			}
			if (value) {
				secrets[field.key] = value;
			}
		}
		if (!name.trim()) {
			throw new Error(t("requiredName"));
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
				toast.success(t("saved"));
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
			toast.success(t("deleted"));
		} catch (cause) {
			toast.error(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusyKey(null);
		}
	};

	const renderProviderChip = (id: ImProvider) => {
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
				{item.hideLabel
					? t(item.vendorKey)
					: `${t(item.vendorKey)} · ${t(item.labelKey)}`}
			</button>
		);
	};

	const renderProviderCard = (id: ImProvider) => {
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
					active ? item.accent : "border-border/60 hover:bg-muted/40"
				}`}
			>
				<div className="flex items-center gap-2">
					<Icon className="size-3.5" />
					<span className="min-w-0 flex-1 truncate text-[12px] font-medium">
						{item.hideLabel
							? t(item.vendorKey)
							: `${t(item.vendorKey)} · ${t(item.labelKey)}`}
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
							? t("connectedCount", { count: connected })
							: detection?.installed
								? t("toConnect")
								: t("notInstalled")}
					</StatusPill>
				</div>
				<div className="text-muted-foreground mt-1.5 text-[10.5px]">
					{detection?.installed
						? t("detectionNeedConfirm", {
								label: detection.label,
								version: detection.version ? ` ${detection.version}` : "",
							})
						: t("noClient")}
				</div>
				<div className="text-muted-foreground mt-0.5 truncate text-[10px]">
					{t(item.noteKey).split(/[：:]/)[0]}
				</div>
			</button>
		);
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
				eyebrow={t("eyebrow")}
				title={t("title")}
				description={t("description")}
				actions={
					<Button
						variant="outline"
						size="sm"
						onClick={() => void load()}
						disabled={busyKey !== null}
					>
						<RefreshCw className="size-3.5" />
						{t("redetect")}
					</Button>
				}
			/>

			<ScanStrip
				items={[
					{
						tone: detections.some((item) => item.installed) ? "green" : "slate",
						title: t("scanDetected", {
							count: detections.filter((item) => item.installed).length,
						}),
						sub: t("scanDetectedSub"),
					},
					{
						tone: channels && channels.length > 0 ? "green" : "slate",
						title: t("scanChannels", { count: channels?.length ?? 0 }),
						sub: t("scanChannelsSub"),
					},
					{
						tone: "green",
						title: t("scanZeroCred"),
						sub: t("scanZeroCredSub"),
					},
					{
						tone: "cyan",
						title: t("scanLoginState"),
						sub: t("scanLoginStateSub"),
					},
				]}
			/>

			<Panel
				kicker="Detected clients"
				title={t("clientsTitle")}
				description={t("clientsDesc")}
				badge={
					<StatusPill tone="syncing">
						{t("installedCount", {
							count: detections.filter((item) => item.installed).length,
						})}
					</StatusPill>
				}
			>
				<div className="space-y-3">
					<div>
						<div className="text-muted-foreground text-[11px] font-medium">
							{t("bridgeGroup")}
						</div>
						<div className="mt-1.5 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
							{BRIDGE_ORDER.map(renderProviderCard)}
						</div>
					</div>
					<div>
						<div className="text-muted-foreground text-[11px] font-medium">
							{t("officialGroup")}
						</div>
						<div className="mt-1.5 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
							{OFFICIAL_ORDER.map(renderProviderCard)}
						</div>
					</div>
				</div>
			</Panel>

			<div className="grid gap-3 md:grid-cols-2">
				<div className="glass-panel rounded-lg p-4">
					<div className="flex items-center gap-2 text-[13px] font-medium">
						<ShieldCheck className="size-4 text-emerald-500" />
						{t("policyTitle")}
					</div>
					<p className="text-muted-foreground mt-1 text-[12px] leading-5">
						{t("policyDesc")}
					</p>
				</div>
				<div className="glass-panel rounded-lg p-4">
					<div className="flex items-center gap-2 text-[13px] font-medium">
						<MessageSquare className="size-4 text-sky-500" />
						{t("credTitle")}
					</div>
					<p className="text-muted-foreground mt-1 text-[12px] leading-5">
						{t("credDesc")}
					</p>
				</div>
			</div>

			<div className="grid gap-5 xl:grid-cols-[1.05fr_1fr]">
				<Panel
					kicker="Configure"
					title={
						editing ? t("editTitle", { name: editing.name }) : t("newChannel")
					}
					description={t(meta.noteKey)}
					action={
						editing ? (
							<Button variant="ghost" size="xs" onClick={resetForm}>
								{t("cancelEdit")}
							</Button>
						) : null
					}
				>
					<div className="space-y-4">
						<div className="flex flex-wrap items-center gap-2">
							{BRIDGE_ORDER.map((id) => renderProviderChip(id))}
							<span className="text-muted-foreground text-[10.5px]">
								{t("officialGroup")}
							</span>
							{OFFICIAL_ORDER.map((id) => renderProviderChip(id))}
						</div>

						<div className="space-y-1.5">
							<Label htmlFor="im-name">{t("fieldName")}</Label>
							<Input
								id="im-name"
								value={name}
								placeholder={t("namePlaceholder", {
									name: meta.hideLabel
										? t(meta.vendorKey)
										: `${t(meta.vendorKey)} · ${t(meta.labelKey)}`,
								})}
								onChange={(event) => setName(event.target.value)}
							/>
						</div>

						<div className="grid gap-3 sm:grid-cols-2">
							{meta.config.map((field) => (
								<div key={field.key} className="space-y-1.5">
									<Label htmlFor={`im-${field.key}`}>{t(field.labelKey)}</Label>
									<Input
										id={`im-${field.key}`}
										value={values[field.key] ?? ""}
										placeholder={
											field.placeholderKey ? t(field.placeholderKey) : undefined
										}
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
									<Label htmlFor={`im-${field.key}`}>{t(field.labelKey)}</Label>
									<Input
										id={`im-${field.key}`}
										type="password"
										autoComplete="off"
										value={values[field.key] ?? ""}
										placeholder={
											editing?.hasSecret
												? t("secretKeepPlaceholder")
												: field.placeholderKey
													? t(field.placeholderKey)
													: undefined
										}
										onChange={(event) =>
											setValues((current) => ({
												...current,
												[field.key]: event.target.value,
											}))
										}
									/>
									{field.hintKey ? (
										<p className="text-muted-foreground text-[11px]">
											{t(field.hintKey)}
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
								{busyKey === "save" ? t("saving") : t("saveTest")}
							</Button>
							<Button
								variant="outline"
								size="sm"
								disabled={busyKey !== null}
								onClick={() => void save(false)}
							>
								{t("saveOnly")}
							</Button>
							<span className="text-muted-foreground text-[11px]">
								{meta.tier === "bridge"
									? t("testBridgeHint")
									: t("testOfficialHint")}
							</span>
						</div>
					</div>
				</Panel>

				<Panel
					kicker="Channels"
					title={t("channelsTitle")}
					description={t("channelsDesc")}
					badge={
						<StatusPill tone="neutral" dot={false}>
							{t("channelCount", { count: channels?.length ?? 0 })}
						</StatusPill>
					}
				>
					{channels && channels.length === 0 ? (
						<ScreenEmpty
							icon={<MessageSquare className="size-5" />}
							title={t("emptyTitle")}
							description={t("emptyDesc")}
						/>
					) : (
						<div className="space-y-4">
							{grouped
								.filter((group) => group.items.length > 0)
								.map((group) => (
									<div key={group.id} className="space-y-2">
										<div className="text-muted-foreground text-[11px]">
											{group.meta.hideLabel
												? t(group.meta.vendorKey)
												: `${t(group.meta.vendorKey)} · ${t(group.meta.labelKey)}`}
											{group.meta.tier === "official" ? t("backupSuffix") : ""}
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
																? t("statusActive")
																: channel.status === "paused"
																	? t("statusPaused")
																	: t("statusError")}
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
															{t("test")}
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
																	{t("pause")}
																</>
															) : (
																<>
																	<Play className="size-3" />
																	{t("enable")}
																</>
															)}
														</Button>
														<Button
															variant="ghost"
															size="xs"
															disabled={busyKey !== null}
															onClick={() => startEdit(channel)}
														>
															{t("edit")}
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
																	{t("confirmDelete")}
																</Button>
																<Button
																	variant="ghost"
																	size="xs"
																	onClick={() => setConfirmId(null)}
																>
																	{t("cancel")}
																</Button>
															</>
														) : (
															<Button
																variant="ghost"
																size="icon-xs"
																title={t("deleteTitle")}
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
														{t("lastTest", {
															time: channel.lastTestedAt
																? formatTime(channel.lastTestedAt, locale)
																: t("untested"),
														})}
														{channel.lastTestOk === null
															? ""
															: channel.lastTestOk
																? t("testSuccess")
																: t("testFail")}
													</span>
													<span>
														{t("credentialsLabel")}
														{channel.hasSecret
															? t("keychainSaved")
															: t("notSaved")}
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
