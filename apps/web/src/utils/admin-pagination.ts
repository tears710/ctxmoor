export function correctedAdminPage(
	page: number,
	pageSize: number,
	query: {
		isSuccess: boolean;
		isFetching: boolean;
		isPlaceholderData: boolean;
		data?: { total: number };
	},
) {
	if (
		!query.isSuccess ||
		query.isFetching ||
		query.isPlaceholderData ||
		!query.data
	) {
		return page;
	}
	return Math.min(
		page,
		Math.max(0, Math.ceil(query.data.total / pageSize) - 1),
	);
}
