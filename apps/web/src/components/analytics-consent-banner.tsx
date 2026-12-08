import { Button } from "@ctxmoor/ui/components/button";
import { useState } from "react";

import {
	analyticsConsentPending,
	denyAnalyticsConsent,
	grantAnalyticsConsent,
} from "@/lib/analytics";
import { useI18n } from "@/lib/i18n";

const COPY = {
	"zh-CN": {
		title: "允许匿名使用统计吗？",
		body: "只记录页面与功能的使用次数，不上传知识库、凭据或对话内容。选择会保存在本机浏览器里。",
		allow: "允许",
		deny: "不允许",
	},
	en: {
		title: "Allow anonymous usage analytics?",
		body: "Only page and feature usage counts are sent. Knowledge bases, credentials and conversation content never are. The choice is stored in this browser.",
		allow: "Allow",
		deny: "No thanks",
	},
} as const;

export function AnalyticsConsentBanner() {
	const { locale } = useI18n();
	const [visible, setVisible] = useState(() => analyticsConsentPending());
	if (!visible) return null;
	const copy = COPY[locale];

	const decide = (allow: boolean) => {
		if (allow) {
			grantAnalyticsConsent();
		} else {
			denyAnalyticsConsent();
		}
		setVisible(false);
	};

	return (
		<div className="fixed inset-x-0 bottom-0 z-50 flex justify-center p-3 sm:p-4">
			<div
				role="dialog"
				aria-live="polite"
				aria-label={copy.title}
				className="bg-card/95 border-border w-full max-w-lg rounded-xl border p-4 shadow-xl backdrop-blur"
			>
				<p className="text-[13px] font-medium">{copy.title}</p>
				<p className="text-muted-foreground mt-1 text-[12px]/relaxed">
					{copy.body}
				</p>
				<div className="mt-3 flex justify-end gap-2">
					<Button size="sm" variant="outline" onClick={() => decide(false)}>
						{copy.deny}
					</Button>
					<Button size="sm" onClick={() => decide(true)}>
						{copy.allow}
					</Button>
				</div>
			</div>
		</div>
	);
}
