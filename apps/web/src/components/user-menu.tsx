import { Button } from "@ctxmoor/ui/components/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@ctxmoor/ui/components/dropdown-menu";
import { Skeleton } from "@ctxmoor/ui/components/skeleton";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { Link2Icon, MessageSquareIcon, ShieldCheck } from "lucide-react";
import { useState } from "react";

import { captureAnalyticsEvent } from "@/lib/analytics";
import { authClient } from "@/lib/auth-client";
import { useT } from "@/lib/i18n";
import { isAdmin } from "@/lib/roles";
import { clearSessionQueries } from "@/utils/trpc";

import { FeedbackDialog } from "./feedback-dialog";

export default function UserMenu() {
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const t = useT();
	const { data: session, isPending } = authClient.useSession();
	const [feedbackOpen, setFeedbackOpen] = useState(false);

	if (isPending) {
		return <Skeleton className="h-9 w-24" />;
	}

	if (!session) {
		return (
			<Link to="/login">
				<Button variant="outline">{t("userMenu.signIn")}</Button>
			</Link>
		);
	}

	return (
		<>
			<DropdownMenu>
				<DropdownMenuTrigger
					render={<Button variant="outline" className="gap-2 pr-3 pl-1.5" />}
				>
					<span className="accent-gradient grid size-6 place-items-center rounded-full text-[10px] font-semibold text-white">
						{session.user.name?.trim().charAt(0).toUpperCase() || "U"}
					</span>
					<span className="max-w-28 truncate">{session.user.name}</span>
				</DropdownMenuTrigger>
				<DropdownMenuContent align="end" className="min-w-52">
					<DropdownMenuGroup>
						<DropdownMenuLabel>{t("userMenu.myAccount")}</DropdownMenuLabel>
						<DropdownMenuSeparator />
						<DropdownMenuItem>{session.user.email}</DropdownMenuItem>
						<DropdownMenuItem
							onClick={() => {
								navigate({
									to: "/settings",
								});
							}}
						>
							<Link2Icon />
							{t("userMenu.connectedAccounts")}
						</DropdownMenuItem>
						<DropdownMenuItem onClick={() => setFeedbackOpen(true)}>
							<MessageSquareIcon />
							{t("userMenu.sendFeedback")}
						</DropdownMenuItem>
						{isAdmin(session.user.role) ? (
							<DropdownMenuItem
								onClick={() => {
									navigate({
										to: "/admin",
									});
								}}
							>
								<ShieldCheck />
								{t("userMenu.adminConsole")}
							</DropdownMenuItem>
						) : null}
						<DropdownMenuItem
							variant="destructive"
							onClick={() => {
								authClient.signOut({
									fetchOptions: {
										onSuccess: async () => {
											await clearSessionQueries(queryClient);
											captureAnalyticsEvent("signed_out", {
												source: "user_menu",
											});
											navigate({
												to: "/",
											});
										},
									},
								});
							}}
						>
							{t("userMenu.signOut")}
						</DropdownMenuItem>
					</DropdownMenuGroup>
				</DropdownMenuContent>
			</DropdownMenu>
			<FeedbackDialog open={feedbackOpen} onOpenChange={setFeedbackOpen} />
		</>
	);
}
