export function shouldSubmitPrompt(
	event: {
		key: string;
		shiftKey: boolean;
		nativeEvent: { isComposing: boolean; keyCode: number };
	},
	isComposing: boolean,
) {
	return (
		event.key === "Enter" &&
		!event.shiftKey &&
		!isComposing &&
		!event.nativeEvent.isComposing &&
		event.nativeEvent.keyCode !== 229
	);
}
