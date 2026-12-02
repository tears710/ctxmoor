import { Button } from "@open-workbench/ui/components/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@open-workbench/ui/components/dropdown-menu";
import { Skeleton } from "@open-workbench/ui/components/skeleton";
import { Link, useNavigate } from "@tanstack/react-router";
import { Link2Icon, ShieldCheck } from "lucide-react";

import { captureAnalyticsEvent } from "@/lib/analytics";
import { authClient } from "@/lib/auth-client";
import { isAdmin } from "@/lib/roles";

export default function UserMenu() {
	const navigate = useNavigate();
	const { data: session, isPending } = authClient.useSession();

	if (isPending) {
		return <Skeleton className="h-9 w-24" />;
	}

	if (!session) {
		return (
			<Link to="/login">
				<Button variant="outline">Sign In</Button>
			</Link>
		);
	}

	return (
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
					<DropdownMenuLabel>My Account</DropdownMenuLabel>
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
						Connected accounts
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
							Admin console
						</DropdownMenuItem>
					) : null}
					<DropdownMenuItem
						variant="destructive"
						onClick={() => {
							authClient.signOut({
								fetchOptions: {
									onSuccess: () => {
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
						Sign Out
					</DropdownMenuItem>
				</DropdownMenuGroup>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
