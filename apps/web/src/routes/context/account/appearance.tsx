import { createFileRoute } from "@tanstack/react-router";
import { useTheme } from "@/components/theme-provider";
import { AccountSection } from "@/features/context/account";
import { Button, Notice, Page, Panel } from "@/features/context/ui";
export const Route = createFileRoute("/context/account/appearance")({
	component: Appearance,
});
function Appearance() {
	const { theme, setTheme, resolvedTheme } = useTheme();
	return (
		<Page
			title="外观"
			subtitle="仅作用于本机的浅色、深色与系统偏好，不涉及 daemon 权限或人类登录。"
		>
			<AccountSection>
				<Panel title="主题偏好">
					<div className="ctx-stack">
						<div className="ctx-inline">
							{[
								{ value: "light", label: "浅色" },
								{ value: "dark", label: "深色" },
								{ value: "system", label: "跟随系统" },
							].map((option) => (
								<Button
									key={option.value}
									variant={
										(theme ?? "system") === option.value ? "default" : "outline"
									}
									aria-pressed={(theme ?? "system") === option.value}
									onClick={() => setTheme(option.value)}
								>
									{option.label}
								</Button>
							))}
						</div>
						<Notice>
							当前偏好：{theme ?? "system"}；当前实际主题：
							{resolvedTheme ?? "读取中"}。复用现有 ThemeProvider
							的本机主题存储。
						</Notice>
					</div>
				</Panel>
			</AccountSection>
		</Page>
	);
}
