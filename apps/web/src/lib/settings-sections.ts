export interface SettingsSectionMeta {
	id: "account" | "appearance" | "about" | "feedback";
	title: string;
	description: string;
	keywords: readonly string[];
}

export type SettingsSectionId = SettingsSectionMeta["id"];

export const SETTINGS_SECTIONS: readonly SettingsSectionMeta[] = [
	{
		id: "account",
		title: "Account & security",
		description:
			"Email verification and the sign-in methods linked to this account.",
		keywords: [
			"account",
			"email",
			"verification",
			"sign-in",
			"login",
			"password",
			"oauth",
			"github",
			"google",
			"security",
			"账号",
			"邮箱",
			"验证",
			"登录",
			"密码",
			"安全",
		],
	},
	{
		id: "appearance",
		title: "Appearance",
		description: "Choose the interface theme for this device.",
		keywords: [
			"theme",
			"appearance",
			"dark",
			"light",
			"system",
			"dark mode",
			"外观",
			"主题",
			"深色",
			"浅色",
			"夜间",
		],
	},
	{
		id: "about",
		title: "About & versions",
		description:
			"Product, protocol and cloud versions for compatibility checks.",
		keywords: [
			"about",
			"version",
			"protocol",
			"update",
			"compatibility",
			"关于",
			"版本",
			"更新",
			"协议",
			"兼容",
		],
	},
	{
		id: "feedback",
		title: "Feedback",
		description: "Report a problem or suggest an improvement.",
		keywords: [
			"feedback",
			"bug",
			"issue",
			"problem",
			"suggestion",
			"report",
			"反馈",
			"问题",
			"建议",
			"意见",
			"报告",
		],
	},
];

export function filterSettingsSections(
	query: string,
	sections: readonly SettingsSectionMeta[] = SETTINGS_SECTIONS,
): SettingsSectionMeta[] {
	const needle = query.trim().toLowerCase();
	if (!needle) return [...sections];
	return sections.filter((section) =>
		[section.title, section.description, ...section.keywords].some((value) =>
			value.toLowerCase().includes(needle),
		),
	);
}
