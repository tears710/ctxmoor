/**
 * zh-CN 是 canonical 字典：新增文案先在这里加键，en.ts 同结构补译。
 * 中文文案遵守小白词表（白话、不堆术语）。
 * 键用点路径命名空间（nav.home / login.authUnreachable），变量用 {host} 形式插值。
 */
export type Dictionary = typeof zhCN;

export const zhCN = {
	app: {
		title: "ctxmoor · 可信上下文控制台",
		description:
			"ctxmoor 把 Agent、Skill、MCP 与本地来源收敛成带证据与作用域的业务本体，并按场景分发给数字分身。",
	},
	common: {
		switchLanguage: "切换语言",
		skipToContent: "跳到主内容",
	},
	console: {
		breadcrumb: "面包屑",
		navLabel: "控制台导航",
		sectionLabel: "导航",
		groups: {
			today: "今日",
			connect: "接入",
			assets: "资产",
			evidence: "证据",
			govern: "治理",
			account: "个人中心",
		},
		items: {
			overview: "总览",
			onboarding: "开始使用",
			connect: "资料接入",
			im: "聊天软件接入",
			localFiles: "本地文件",
			cookieBridge: "网页登录态",
			skills: "技能与工具",
			memoryKnowledge: "记忆与知识",
			knowledgeBases: "知识库",
			sources: "资料来源",
			packs: "任务包",
			rawData: "原始文件",
			identity: "重复项合并",
			memory: "词条整理",
			ontology: "关系与出处",
			audit: "操作记录",
			governance: "待我审批",
			agents: "助手与密钥",
			capabilities: "允许使用的范围",
			persona: "性格与试用检查",
			profile: "个人资料",
			security: "账号安全",
			tokens: "令牌管理",
			appearance: "外观与语言",
		},
	},
	nav: {
		home: "首页",
		console: "控制台",
		ontology: "本体",
		audit: "审计",
	},
	userMenu: {
		signIn: "登录",
		myAccount: "我的账号",
		connectedAccounts: "关联账号",
		sendFeedback: "反馈问题",
		adminConsole: "管理后台",
		signOut: "退出登录",
	},
	login: {
		consoleSuffix: "控制台",
		authUnreachable:
			"身份服务不可达：请确认本机可以访问 {host}（办公网络可能拦截该域名）。",
		footerNote:
			"身份认证由 Better Auth 提供 · 登录后才能访问本机 daemon 控制台",
	},
	auth: {
		signUp: {
			title: "创建账号",
			subtitle: "登录、支付与 AI，一个工作台全搞定。",
			name: "名字",
			email: "邮箱",
			password: "密码",
			submit: "注册",
			submitting: "提交中…",
			switchToSignIn: "已经有账号了？去登录",
			successToast: "注册成功",
			errors: {
				nameMin: "名字至少要有 2 个字符",
				emailInvalid: "邮箱格式不对",
				passwordMin: "密码至少要有 8 位",
			},
		},
		social: {
			continueWith: "使用 {provider} 继续",
			redirecting: "正在跳转…",
			orEmail: "或使用邮箱继续",
			unavailable: "{provider} 登录暂不可用",
			failed: "第三方登录失败",
		},
	},
	landing: {
		badge: "开源 · 生产可用",
		heroTitleLead: "把下一个想法放进 ",
		heroTitleAccent: "同一个 ctxmoor",
		heroTitleTail: "。",
		heroSubtitle:
			"一套已经打通登录、API、支付和 AI 的全栈起点。喜欢的部分留下，其余随意替换，节奏不断。",
		openDashboard: "打开工作台",
		tryAiChat: "试试 AI 对话",
		liveWorkspace: "实时工作台",
		systemOverview: "系统状态",
		online: "在线",
		apiHealth: "API 健康",
		checking: "检测中…",
		connected: "已连接",
		offline: "离线",
		authProviders: "登录方式",
		authProvidersValue: "邮箱 · GitHub · Google",
		billing: "支付",
		billingValue: "Polar 结账",
		terminal: "终端",
		features: {
			authTitle: "合身的登录体系",
			authDescription:
				"邮箱、GitHub、Google 登录共用同一套会话模型，账号关联管理内置其中。",
			aiTitle: "AI 优先的界面",
			aiDescription:
				"流式对话工作台直连你的服务器，工具、提示词与模型实验开箱即用。",
			billingTitle: "一键支付",
			billingDescription: "Polar 结账与客户中心已经接到同一套登录身份上。",
		},
	},
};
