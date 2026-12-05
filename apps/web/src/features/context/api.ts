import {
	type QueryClient,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { authClient } from "@/lib/auth-client";
import { isTauri } from "@/lib/desktop";
import type { MutationMap, QueryMap } from "./types";

function record(value: unknown): Record<string, unknown> | null {
	return value !== null && typeof value === "object" && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: null;
}
async function transport<T>(
	procedure: string,
	input: unknown,
	method: "GET" | "POST",
): Promise<T> {
	const params =
		input === undefined
			? ""
			: `?input=${encodeURIComponent(JSON.stringify(input))}`;
	const base = isTauri() ? "http://127.0.0.1:8787" : "/context-api";
	const response = await fetch(
		`${base}/trpc/${procedure}${method === "GET" ? params : ""}`,
		{
			method,
			credentials: "include",
			cache: "no-store",
			headers:
				method === "POST" ? { "Content-Type": "application/json" } : undefined,
			body: method === "POST" ? JSON.stringify(input ?? null) : undefined,
		},
	);
	let payload: unknown;
	try {
		payload = await response.json();
	} catch {
		throw new Error(`Context API 未返回 JSON（HTTP ${response.status}）`);
	}
	const envelope = record(payload);
	const error = record(envelope?.error);
	if (!response.ok || error) {
		const message =
			typeof error?.message === "string"
				? error.message
				: `Context API 请求失败（HTTP ${response.status}）`;
		throw new Error(message);
	}
	const result = record(envelope?.result);
	if (!result || !Object.hasOwn(result, "data"))
		throw new Error("Context API 响应格式不匹配");
	return result.data as T;
}
export function query<K extends keyof QueryMap>(
	procedure: K,
	input: QueryMap[K][0],
): Promise<QueryMap[K][1]> {
	return transport(procedure, input, "GET");
}
export function mutate<K extends keyof MutationMap>(
	procedure: K,
	input: MutationMap[K][0],
): Promise<MutationMap[K][1]> {
	return transport(procedure, input, "POST");
}
export function useRpc<K extends keyof QueryMap>(
	procedure: K,
	input: QueryMap[K][0],
	enabled = true,
) {
	const { data: session } = authClient.useSession();
	const userId = session?.user.id ?? null;
	return useQuery({
		queryKey: ["context", userId, procedure, input],
		queryFn: () => query(procedure, input),
		enabled: enabled && userId !== null,
		retry: false,
		staleTime: 0,
	});
}
export async function refreshContext(client: QueryClient) {
	client.removeQueries({ queryKey: ["context"], type: "inactive" });
	await client.invalidateQueries({ queryKey: ["context"] });
}
export async function clearContext(client: QueryClient) {
	await client.cancelQueries({ queryKey: ["context"] });
	client.removeQueries({ queryKey: ["context"] });
	client.getMutationCache().clear();
}
export function useWriter() {
	const client = useQueryClient();
	const [pending, setPending] = useState(false);
	const busy = useRef(false);
	const [error, setError] = useState<string | null>(null);
	async function run<T>(
		operation: () => Promise<T>,
		success = "已提交，状态以服务器返回为准",
	): Promise<T | undefined> {
		if (busy.current) return undefined;
		busy.current = true;
		setPending(true);
		setError(null);
		try {
			const result = await operation();
			await refreshContext(client);
			if (success) toast.success(success);
			return result;
		} catch (cause) {
			const message = cause instanceof Error ? cause.message : "提交失败";
			setError(message);
			toast.error(message);
			return undefined;
		} finally {
			busy.current = false;
			setPending(false);
		}
	}
	return { run, pending, error };
}
export function useSnapshot() {
	const owner = useRpc("owner.status", undefined);
	return useRpc("console.snapshot", undefined, owner.data?.isOwner === true);
}
export { record };
