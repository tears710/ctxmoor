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
import { Input } from "@ctxmoor/ui/components/input";
import { Skeleton } from "@ctxmoor/ui/components/skeleton";
import { cn } from "@ctxmoor/ui/lib/utils";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, redirect } from "@tanstack/react-router";
import {
	Ban,
	CheckCircle2,
	ChevronLeft,
	ChevronRight,
	Crown,
	KeyRound,
	MoreHorizontal,
	Plus,
	RefreshCw,
	Search,
	ShieldCheck,
	Trash2,
	UserRound,
	Users,
	UserX,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { authClient } from "@/lib/auth-client";
import { isAdmin, parseRoles } from "@/lib/roles";
import { correctedAdminPage } from "@/utils/admin-pagination";
import {
	adminStatsQueryKey,
	adminUsersQueryKey,
} from "@/utils/private-query-cache";

const PAGE_SIZE = 20;
const dateFormatter = new Intl.DateTimeFormat("en", {
	month: "short",
	day: "numeric",
	year: "numeric",
});

type AdminUser = {
	id: string;
	name: string;
	email: string;
	role?: string | string[] | null;
	banned?: boolean | null;
	banReason?: string | null;
	banExpires?: string | Date | null;
	createdAt?: string | Date | null;
	emailVerified?: boolean | null;
};

type UsersPage = {
	users: AdminUser[];
	total: number;
	limit?: number;
	offset?: number;
};

type AdminAction =
	| { type: "promote"; user: AdminUser }
	| { type: "demote"; user: AdminUser }
	| { type: "ban"; user: AdminUser; reason?: string }
	| { type: "unban"; user: AdminUser }
	| { type: "revokeSessions"; user: AdminUser }
	| { type: "delete"; user: AdminUser };

type CreateUserForm = {
	name: string;
	email: string;
	password: string;
	role: "user" | "admin";
};

const emptyCreateUserForm: CreateUserForm = {
	name: "",
	email: "",
	password: "",
	role: "user",
};

export const Route = createFileRoute("/_auth/admin")({
	component: AdminPage,
	beforeLoad: async () => {
		const { data } = await authClient.getSession();
		if (!data) {
			throw redirect({
				to: "/login",
				search: { next: "/admin" },
			});
		}
		if (!isAdmin(data.user.role)) {
			throw redirect({ to: "/dashboard" });
		}
		return { session: data };
	},
});

function AdminPage() {
	const queryClient = useQueryClient();
	const { data: currentSession } = authClient.useSession();
	const currentUserId = currentSession?.user.id;
	const [search, setSearch] = useState("");
	const [searchField, setSearchField] = useState<"email" | "name">("email");
	const [page, setPage] = useState(0);
	const [showCreateUser, setShowCreateUser] = useState(false);
	const [createUserForm, setCreateUserForm] =
		useState<CreateUserForm>(emptyCreateUserForm);
	const debouncedSearch = useDebouncedValue(search, 300);

	const usersQuery = useQuery({
		queryKey: [
			...adminUsersQueryKey(currentUserId),
			debouncedSearch,
			searchField,
			page,
		],
		enabled: Boolean(currentUserId && isAdmin(currentSession?.user.role)),
		queryFn: async () => {
			const { data, error } = await authClient.admin.listUsers({
				query: {
					limit: PAGE_SIZE,
					offset: page * PAGE_SIZE,
					sortBy: "createdAt",
					sortDirection: "desc",
					...(debouncedSearch
						? {
								searchValue: debouncedSearch,
								searchField,
								searchOperator: "contains",
							}
						: {}),
				},
			});
			if (error) {
				throw new Error(error.message || "Failed to load users");
			}
			return data as UsersPage;
		},
	});

	const statsQuery = useQuery({
		queryKey: adminStatsQueryKey(currentUserId),
		enabled: Boolean(currentUserId && isAdmin(currentSession?.user.role)),
		queryFn: async () => {
			const [all, admins, banned] = await Promise.all([
				authClient.admin.listUsers({
					query: { limit: 1, offset: 0 },
				}),
				authClient.admin.listUsers({
					query: {
						limit: 1,
						offset: 0,
						filterField: "role",
						filterValue: "admin",
						filterOperator: "eq",
					},
				}),
				authClient.admin.listUsers({
					query: {
						limit: 1,
						offset: 0,
						filterField: "banned",
						filterValue: true,
						filterOperator: "eq",
					},
				}),
			]);
			for (const result of [all, admins, banned]) {
				if (result.error) {
					throw new Error(result.error.message || "Failed to load stats");
				}
			}
			return {
				total: all.data?.total ?? 0,
				admins: admins.data?.total ?? 0,
				banned: banned.data?.total ?? 0,
			};
		},
	});

	const actionMutation = useMutation({
		mutationFn: async (action: AdminAction) => {
			switch (action.type) {
				case "promote": {
					const { error } = await authClient.admin.setRole({
						userId: action.user.id,
						role: "admin",
					});
					if (error) throw new Error(error.message);
					return `${action.user.name} is now an admin`;
				}
				case "demote": {
					const { error } = await authClient.admin.setRole({
						userId: action.user.id,
						role: "user",
					});
					if (error) throw new Error(error.message);
					return `${action.user.name} is now a regular user`;
				}
				case "ban": {
					const { error } = await authClient.admin.banUser({
						userId: action.user.id,
						banReason: action.reason,
					});
					if (error) throw new Error(error.message);
					return `${action.user.name} has been banned`;
				}
				case "unban": {
					const { error } = await authClient.admin.unbanUser({
						userId: action.user.id,
					});
					if (error) throw new Error(error.message);
					return `${action.user.name} has been unbanned`;
				}
				case "revokeSessions": {
					const { error } = await authClient.admin.revokeUserSessions({
						userId: action.user.id,
					});
					if (error) throw new Error(error.message);
					return `Sessions revoked for ${action.user.name}`;
				}
				case "delete": {
					const { error } = await authClient.admin.removeUser({
						userId: action.user.id,
					});
					if (error) throw new Error(error.message);
					return `${action.user.name} was deleted`;
				}
			}
		},
		onSuccess: async (message) => {
			toast.success(message);
			await Promise.all([
				queryClient.invalidateQueries({
					queryKey: adminUsersQueryKey(currentUserId),
				}),
				queryClient.invalidateQueries({
					queryKey: adminStatsQueryKey(currentUserId),
				}),
			]);
		},
		onError: (error) => {
			toast.error(
				error instanceof Error ? error.message : "Admin action failed",
			);
		},
	});

	const createUserMutation = useMutation({
		mutationFn: async (form: CreateUserForm) => {
			const { error } = await authClient.admin.createUser({
				name: form.name.trim(),
				email: form.email.trim(),
				password: form.password,
				role: form.role,
			});
			if (error) throw new Error(error.message);
		},
		onSuccess: async () => {
			toast.success("User created");
			setCreateUserForm(emptyCreateUserForm);
			setShowCreateUser(false);
			await Promise.all([
				queryClient.invalidateQueries({
					queryKey: adminUsersQueryKey(currentUserId),
				}),
				queryClient.invalidateQueries({
					queryKey: adminStatsQueryKey(currentUserId),
				}),
			]);
		},
		onError: (error) => {
			toast.error(
				error instanceof Error ? error.message : "Failed to create user",
			);
		},
	});

	const users = usersQuery.data?.users ?? [];
	const total = usersQuery.data?.total ?? 0;
	const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
	const rangeStart = total === 0 ? 0 : page * PAGE_SIZE + 1;
	const rangeEnd = Math.min((page + 1) * PAGE_SIZE, total);

	const correctedPage = correctedAdminPage(page, PAGE_SIZE, usersQuery);
	useEffect(() => {
		if (correctedPage !== page) setPage(correctedPage);
	}, [page, correctedPage]);

	function refreshAll() {
		void Promise.all([usersQuery.refetch(), statsQuery.refetch()]);
	}

	function handleAction(action: AdminAction) {
		actionMutation.mutate(action);
	}

	function handleBan(user: AdminUser) {
		const reason = window.prompt(
			`Reason for banning ${user.name}? Leave blank for no reason.`,
			"Policy violation",
		);
		if (reason === null) return;
		handleAction({
			type: "ban",
			user,
			reason: reason.trim() || undefined,
		});
	}

	function handleDelete(user: AdminUser) {
		if (
			!window.confirm(
				`Permanently delete ${user.name}? This removes the user and their sessions.`,
			)
		) {
			return;
		}
		handleAction({ type: "delete", user });
	}

	function handleRevokeSessions(user: AdminUser) {
		if (!window.confirm(`Revoke every session for ${user.name}?`)) return;
		handleAction({ type: "revokeSessions", user });
	}

	function handleDemote(user: AdminUser) {
		if (!window.confirm(`Remove the admin role from ${user.name}?`)) return;
		handleAction({ type: "demote", user });
	}

	return (
		<div className="mx-auto w-full max-w-6xl px-4 py-10">
			<div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
				<div>
					<p className="text-muted-foreground text-[10px] font-medium tracking-[0.2em] uppercase">
						Administration
					</p>
					<h1 className="font-heading mt-2 text-3xl font-semibold tracking-tight">
						User management
					</h1>
					<p className="text-muted-foreground mt-2 max-w-2xl text-sm/relaxed">
						Review accounts, assign roles, revoke access, and keep the workspace
						healthy.
					</p>
				</div>
				<div className="flex flex-wrap items-center gap-2">
					<Button
						variant="outline"
						onClick={refreshAll}
						disabled={usersQuery.isFetching || statsQuery.isFetching}
					>
						<RefreshCw
							className={cn(
								"size-3.5",
								(usersQuery.isFetching || statsQuery.isFetching) &&
									"animate-spin",
							)}
						/>
						Refresh
					</Button>
					<Button
						onClick={() => setShowCreateUser((value) => !value)}
						className="gap-2"
					>
						<Plus className="size-3.5" />
						New user
					</Button>
				</div>
			</div>

			<div className="mb-4 grid gap-3 sm:grid-cols-3">
				<StatCard
					label="Total users"
					value={statsQuery.data?.total}
					icon={Users}
					tone="text-cyan-500 dark:text-cyan-300"
					loading={statsQuery.isLoading}
				/>
				<StatCard
					label="Administrators"
					value={statsQuery.data?.admins}
					icon={ShieldCheck}
					tone="text-violet-500 dark:text-violet-300"
					loading={statsQuery.isLoading}
				/>
				<StatCard
					label="Banned"
					value={statsQuery.data?.banned}
					icon={Ban}
					tone="text-rose-500 dark:text-rose-300"
					loading={statsQuery.isLoading}
				/>
			</div>

			{showCreateUser ? (
				<form
					className="glass-panel mb-4 rounded-2xl p-4"
					onSubmit={(event) => {
						event.preventDefault();
						createUserMutation.mutate(createUserForm);
					}}
				>
					<div className="mb-4 flex items-start justify-between gap-4">
						<div>
							<h2 className="font-heading text-base font-medium">
								Create a user
							</h2>
							<p className="text-muted-foreground mt-1 text-xs">
								The account can sign in immediately with the password you set.
							</p>
						</div>
						<Button
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => setShowCreateUser(false)}
						>
							Cancel
						</Button>
					</div>
					<div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
						<Field label="Name" htmlFor="admin-create-name">
							<Input
								id="admin-create-name"
								value={createUserForm.name}
								onChange={(event) =>
									setCreateUserForm((form) => ({
										...form,
										name: event.target.value,
									}))
								}
								placeholder="Ada Lovelace"
								autoComplete="off"
								required
							/>
						</Field>
						<Field label="Email" htmlFor="admin-create-email">
							<Input
								id="admin-create-email"
								type="email"
								value={createUserForm.email}
								onChange={(event) =>
									setCreateUserForm((form) => ({
										...form,
										email: event.target.value,
									}))
								}
								placeholder="ada@example.com"
								autoComplete="off"
								required
							/>
						</Field>
						<Field label="Password" htmlFor="admin-create-password">
							<Input
								id="admin-create-password"
								type="password"
								value={createUserForm.password}
								onChange={(event) =>
									setCreateUserForm((form) => ({
										...form,
										password: event.target.value,
									}))
								}
								placeholder="At least 8 characters"
								autoComplete="new-password"
								minLength={8}
								required
							/>
						</Field>
						<Field label="Role" htmlFor="admin-create-role">
							<select
								id="admin-create-role"
								value={createUserForm.role}
								onChange={(event) =>
									setCreateUserForm((form) => ({
										...form,
										role: event.target.value as "user" | "admin",
									}))
								}
								className="border-border/70 bg-card/35 hover:border-border focus-visible:border-primary/60 focus-visible:ring-primary/20 h-9 w-full rounded-xl border px-3 text-sm shadow-[inset_0_1px_0_rgb(255_255_255/0.04)] backdrop-blur-md transition-[border-color,box-shadow,background-color] outline-none focus-visible:ring-2 dark:bg-white/[0.04]"
							>
								<option value="user">User</option>
								<option value="admin">Admin</option>
							</select>
						</Field>
					</div>
					<div className="mt-4 flex justify-end">
						<Button type="submit" disabled={createUserMutation.isPending}>
							{createUserMutation.isPending ? "Creating…" : "Create user"}
						</Button>
					</div>
				</form>
			) : null}

			<div className="glass-panel overflow-hidden rounded-2xl">
				<div className="border-border/50 flex flex-col gap-3 border-b p-4 sm:flex-row sm:items-center sm:justify-between">
					<div className="relative w-full sm:max-w-sm">
						<Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2" />
						<Input
							value={search}
							onChange={(event) => {
								setSearch(event.target.value);
								setPage(0);
							}}
							placeholder={`Search by ${searchField}`}
							className="pl-9"
							autoComplete="off"
						/>
					</div>
					<div className="flex items-center gap-2">
						<span className="text-muted-foreground text-[10px] font-medium tracking-[0.12em] uppercase">
							Search in
						</span>
						<select
							value={searchField}
							onChange={(event) => {
								setSearchField(event.target.value as "email" | "name");
								setPage(0);
							}}
							className="border-border/70 bg-card/35 hover:border-border focus-visible:border-primary/60 focus-visible:ring-primary/20 h-8 rounded-lg border px-2 text-xs backdrop-blur-md outline-none focus-visible:ring-2"
						>
							<option value="email">Email</option>
							<option value="name">Name</option>
						</select>
					</div>
				</div>

				<div className="overflow-x-auto">
					<table className="w-full min-w-[820px] border-collapse text-left text-sm">
						<thead>
							<tr className="border-border/40 text-muted-foreground border-b text-[10px] tracking-[0.14em] uppercase">
								<th className="px-4 py-3 font-medium">User</th>
								<th className="px-4 py-3 font-medium">Role</th>
								<th className="px-4 py-3 font-medium">Status</th>
								<th className="px-4 py-3 font-medium">Joined</th>
								<th className="px-4 py-3 text-right font-medium">Actions</th>
							</tr>
						</thead>
						<tbody>
							{usersQuery.isLoading ? (
								Array.from({ length: 6 }).map((_, index) => (
									<tr
										key={`admin-skeleton-${index}`}
										className="border-border/30 border-b last:border-0"
									>
										<td className="px-4 py-3.5" colSpan={5}>
											<Skeleton className="h-9 w-full rounded-xl" />
										</td>
									</tr>
								))
							) : usersQuery.isError ? (
								<tr>
									<td className="px-4 py-10 text-center" colSpan={5}>
										<p className="text-sm font-medium">Could not load users</p>
										<p className="text-muted-foreground mt-1 text-xs">
											{usersQuery.error instanceof Error
												? usersQuery.error.message
												: "Unknown error"}
										</p>
									</td>
								</tr>
							) : users.length === 0 ? (
								<tr>
									<td className="px-4 py-12 text-center" colSpan={5}>
										<div className="border-border/60 bg-card/30 mx-auto grid size-11 place-items-center rounded-2xl border">
											<UserX className="text-muted-foreground size-5" />
										</div>
										<p className="mt-3 text-sm font-medium">No users found</p>
										<p className="text-muted-foreground mt-1 text-xs">
											Try a different search or create a new account.
										</p>
									</td>
								</tr>
							) : (
								users.map((user) => {
									const roles = parseRoles(user.role);
									const admin = roles.includes("admin");
									const isSelf = user.id === currentUserId;
									const banned = Boolean(user.banned);
									return (
										<tr
											key={user.id}
											className="border-border/30 hover:bg-card/20 border-b transition-colors last:border-0"
										>
											<td className="px-4 py-3.5">
												<div className="flex items-center gap-3">
													<div className="accent-gradient grid size-9 shrink-0 place-items-center rounded-xl text-xs font-semibold text-white shadow-lg">
														{user.name?.trim().charAt(0).toUpperCase() || "U"}
													</div>
													<div className="min-w-0">
														<div className="flex items-center gap-2">
															<p className="max-w-56 truncate text-sm font-medium">
																{user.name}
															</p>
															{isSelf ? (
																<span className="border-border/60 bg-card/40 text-muted-foreground rounded-full border px-1.5 py-0.5 text-[9px]">
																	You
																</span>
															) : null}
														</div>
														<p className="text-muted-foreground max-w-64 truncate text-[11px]">
															{user.email}
														</p>
													</div>
												</div>
											</td>
											<td className="px-4 py-3.5">
												<RoleBadge roles={roles} />
											</td>
											<td className="px-4 py-3.5">
												<StatusBadge banned={banned} />
												{banned && user.banReason ? (
													<p className="text-muted-foreground mt-1 max-w-48 truncate text-[10px]">
														{user.banReason}
													</p>
												) : null}
											</td>
											<td className="text-muted-foreground px-4 py-3.5 text-xs whitespace-nowrap">
												{formatDate(user.createdAt)}
											</td>
											<td className="px-4 py-3.5 text-right">
												<DropdownMenu>
													<DropdownMenuTrigger
														render={
															<Button
																variant="ghost"
																size="icon-sm"
																aria-label={`Actions for ${user.name}`}
															/>
														}
													>
														<MoreHorizontal />
													</DropdownMenuTrigger>
													<DropdownMenuContent align="end" className="min-w-48">
														<DropdownMenuGroup>
															<DropdownMenuLabel className="truncate">
																{user.name}
															</DropdownMenuLabel>
															<DropdownMenuSeparator />
															{isSelf ? null : (
																<>
																	{admin ? (
																		<DropdownMenuItem
																			onClick={() => handleDemote(user)}
																			disabled={actionMutation.isPending}
																		>
																			<UserRound />
																			Remove admin role
																		</DropdownMenuItem>
																	) : (
																		<DropdownMenuItem
																			onClick={() =>
																				handleAction({ type: "promote", user })
																			}
																			disabled={actionMutation.isPending}
																		>
																			<Crown />
																			Make admin
																		</DropdownMenuItem>
																	)}
																	{banned ? (
																		<DropdownMenuItem
																			onClick={() =>
																				handleAction({ type: "unban", user })
																			}
																			disabled={actionMutation.isPending}
																		>
																			<CheckCircle2 />
																			Unban user
																		</DropdownMenuItem>
																	) : (
																		<DropdownMenuItem
																			onClick={() => handleBan(user)}
																			disabled={actionMutation.isPending}
																		>
																			<Ban />
																			Ban user
																		</DropdownMenuItem>
																	)}
																</>
															)}
															<DropdownMenuItem
																onClick={() => handleRevokeSessions(user)}
																disabled={actionMutation.isPending}
															>
																<KeyRound />
																Revoke sessions
															</DropdownMenuItem>
															{isSelf ? null : (
																<>
																	<DropdownMenuSeparator />
																	<DropdownMenuItem
																		variant="destructive"
																		onClick={() => handleDelete(user)}
																		disabled={actionMutation.isPending}
																	>
																		<Trash2 />
																		Delete user
																	</DropdownMenuItem>
																</>
															)}
														</DropdownMenuGroup>
													</DropdownMenuContent>
												</DropdownMenu>
											</td>
										</tr>
									);
								})
							)}
						</tbody>
					</table>
				</div>

				<div className="border-border/50 flex flex-col gap-2 border-t px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
					<p className="text-muted-foreground text-xs">
						{total === 0
							? "No users"
							: `Showing ${rangeStart}–${rangeEnd} of ${total}`}
					</p>
					<div className="flex items-center gap-2">
						<Button
							variant="outline"
							size="sm"
							onClick={() => setPage((value) => Math.max(0, value - 1))}
							disabled={page === 0 || usersQuery.isFetching}
						>
							<ChevronLeft className="size-3.5" />
							Previous
						</Button>
						<span className="text-muted-foreground min-w-16 text-center text-xs">
							{page + 1} / {totalPages}
						</span>
						<Button
							variant="outline"
							size="sm"
							onClick={() =>
								setPage((value) => Math.min(totalPages - 1, value + 1))
							}
							disabled={page >= totalPages - 1 || usersQuery.isFetching}
						>
							Next
							<ChevronRight className="size-3.5" />
						</Button>
					</div>
				</div>
			</div>
		</div>
	);
}

function StatCard({
	label,
	value,
	icon: Icon,
	tone,
	loading,
}: {
	label: string;
	value?: number;
	icon: typeof Users;
	tone: string;
	loading: boolean;
}) {
	return (
		<div className="glass-panel flex items-center gap-3 rounded-2xl p-4">
			<div className="border-border/60 bg-card/40 grid size-10 place-items-center rounded-xl border">
				<Icon className={cn("size-4", tone)} />
			</div>
			<div>
				<p className="text-muted-foreground text-[10px] tracking-[0.14em] uppercase">
					{label}
				</p>
				{loading ? (
					<Skeleton className="mt-1 h-6 w-12 rounded-md" />
				) : (
					<p className="font-heading mt-0.5 text-xl font-semibold tracking-tight">
						{value ?? 0}
					</p>
				)}
			</div>
		</div>
	);
}

function RoleBadge({ roles }: { roles: string[] }) {
	const admin = roles.includes("admin");
	return (
		<span
			className={cn(
				"inline-flex items-center gap-1.5 rounded-full border px-2 py-1 text-[10px] font-medium",
				admin
					? "border-violet-400/25 bg-violet-400/10 text-violet-600 dark:text-violet-300"
					: "border-border/60 bg-card/40 text-muted-foreground",
			)}
		>
			{admin ? <Crown className="size-3" /> : <UserRound className="size-3" />}
			{roles.length > 0 ? roles.join(" + ") : "user"}
		</span>
	);
}

function StatusBadge({ banned }: { banned: boolean }) {
	return (
		<span
			className={cn(
				"inline-flex items-center gap-1.5 rounded-full border px-2 py-1 text-[10px] font-medium",
				banned
					? "border-rose-400/25 bg-rose-400/10 text-rose-600 dark:text-rose-300"
					: "border-emerald-400/25 bg-emerald-400/10 text-emerald-600 dark:text-emerald-300",
			)}
		>
			{banned ? (
				<Ban className="size-3" />
			) : (
				<CheckCircle2 className="size-3" />
			)}
			{banned ? "Banned" : "Active"}
		</span>
	);
}

function Field({
	label,
	htmlFor,
	children,
}: {
	label: string;
	htmlFor: string;
	children: React.ReactNode;
}) {
	return (
		<label htmlFor={htmlFor} className="space-y-1.5">
			<span className="text-muted-foreground text-[10px] font-medium tracking-[0.12em] uppercase">
				{label}
			</span>
			{children}
		</label>
	);
}

function formatDate(value?: string | Date | null) {
	if (!value) return "—";
	const date = new Date(value);
	if (Number.isNaN(date.getTime())) return "—";
	return dateFormatter.format(date);
}

function useDebouncedValue<T>(value: T, delay: number) {
	const [debounced, setDebounced] = useState(value);
	useEffect(() => {
		const timer = window.setTimeout(() => setDebounced(value), delay);
		return () => window.clearTimeout(timer);
	}, [delay, value]);
	return debounced;
}
