import { useSyncExternalStore } from "react";

export interface ActivitySnapshot {
	active: number;
}

let activeCount = 0;
const listeners = new Set<() => void>();

let snapshot: ActivitySnapshot = { active: 0 };

function recompute() {
	snapshot = { active: activeCount };
	for (const listener of listeners) listener();
}

export function registerActivity(): () => void {
	activeCount += 1;
	recompute();
	let released = false;
	return () => {
		if (released) return;
		released = true;
		activeCount -= 1;
		recompute();
	};
}

function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

function getSnapshot() {
	return snapshot;
}

export function useAppActivity(): ActivitySnapshot {
	return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
