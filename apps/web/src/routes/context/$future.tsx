import { createFileRoute, Link } from "@tanstack/react-router";
import { Notice, Page, Panel } from "@/features/context/ui";
export const Route = createFileRoute("/context/$future")({ component: Future });
const pages: Record<string, string> = {
	sources: "数据来源",
	persona: "人设",
	memory: "记忆",
	twins: "数字分身",
	ontology: "业务本体",
	governance: "治理",
};
function Future() {
	const { future } = Route.useParams();
	return (
		<Page
			title={Object.hasOwn(pages, future) ? pages[future]! : "功能未提供"}
			subtitle="后续里程碑，导航仅作入口，不代表在线功能。"
		>
			<Panel title="M2 / M3 后置">
				<Notice>
					当前 API 未提供此功能。没有模拟数据、假在线状态或可提交的演示操作。
				</Notice>
				<Link to="/context">返回 M1 驾驶舱 →</Link>
			</Panel>
		</Page>
	);
}
