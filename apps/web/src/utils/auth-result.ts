export function assertAuthSuccess(
	result: { error?: { message?: string } | null },
	fallback: string,
) {
	if (result.error) throw new Error(result.error.message || fallback);
}
