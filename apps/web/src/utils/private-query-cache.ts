import type { QueryClient } from "@tanstack/react-query";

export const billingQueryKey = (userId: string | undefined) =>
	["polar", userId, "customer-state"] as const;
export const adminUsersQueryKey = (userId: string | undefined) =>
	["admin-users", userId] as const;
export const adminStatsQueryKey = (userId: string | undefined) =>
	["admin-user-stats", userId] as const;

export async function clearSessionQueries(client: QueryClient) {
	// Cancel first: a late response must not repopulate the signed-out cache.
	await client.cancelQueries();
	client.clear();
}
