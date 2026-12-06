import type { ScanAdapter } from "../types";
import { claudeCodeAdapter } from "./claude-code";
import { codexAdapter } from "./codex";
import { qoderAdapter } from "./qoder";

export { claudeCodeAdapter, codexAdapter, qoderAdapter };

export const defaultAdapters: ScanAdapter[] = [
	qoderAdapter,
	claudeCodeAdapter,
	codexAdapter,
];
