const COMPACT_KEY = "ctxmoor.ui.compact";
const REDUCE_MOTION_KEY = "ctxmoor.ui.reduce-motion";

export const UI_PREFS_EVENT = "ctxmoor:prefs-changed";

export interface UiPreferences {
	compact: boolean;
	reduceMotion: boolean;
}

function readFlag(key: string): boolean {
	try {
		return window.localStorage.getItem(key) === "true";
	} catch {
		return false;
	}
}

export function readUiPreferences(): UiPreferences {
	return {
		compact: readFlag(COMPACT_KEY),
		reduceMotion: readFlag(REDUCE_MOTION_KEY),
	};
}

export function writeUiPreferences(next: UiPreferences): void {
	try {
		window.localStorage.setItem(COMPACT_KEY, String(next.compact));
		window.localStorage.setItem(REDUCE_MOTION_KEY, String(next.reduceMotion));
	} catch {
		// Private-mode storage failures fall back to the in-memory event only.
	}
	window.dispatchEvent(new Event(UI_PREFS_EVENT));
}
