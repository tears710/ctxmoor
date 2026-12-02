export const ADMIN_ROLE = "admin";

export function parseRoles(role?: string | string[] | null): string[] {
	if (!role) return [];
	if (Array.isArray(role)) {
		return role.flatMap((value) => parseRoles(value));
	}
	return role
		.split(",")
		.map((value) => value.trim())
		.filter(Boolean);
}

export function hasRole(
	role: string | string[] | null | undefined,
	target: string,
): boolean {
	return parseRoles(role).includes(target);
}

export function isAdmin(role: string | string[] | null | undefined): boolean {
	return hasRole(role, ADMIN_ROLE);
}
