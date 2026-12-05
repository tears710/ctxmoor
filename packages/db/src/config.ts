export type DatabaseConfig = {
	DATABASE_URL?: string;
	DATABASE_URL_UNPOOLED?: string;
};

export function getDatabaseUrl(
	env: DatabaseConfig,
	preferUnpooled = false,
): string {
	for (const key of ["DATABASE_URL", "DATABASE_URL_UNPOOLED"] as const) {
		const value = env[key];
		if (!value) continue;
		try {
			const url = new URL(value);
			if (
				!["postgres:", "postgresql:"].includes(url.protocol) ||
				!url.hostname
			) {
				throw new Error("Invalid PostgreSQL URL");
			}
		} catch {
			throw new Error(`${key} must be a postgres:// or postgresql:// URL`);
		}
	}

	const connectionString = preferUnpooled
		? env.DATABASE_URL_UNPOOLED || env.DATABASE_URL
		: env.DATABASE_URL || env.DATABASE_URL_UNPOOLED;
	if (!connectionString) {
		throw new Error("DATABASE_URL_UNPOOLED or DATABASE_URL must be set");
	}
	return connectionString;
}
