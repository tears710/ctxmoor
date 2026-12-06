import { Button } from "@ctxmoor/ui/components/button";
import {
	StatusPill,
	type StatusTone,
} from "@ctxmoor/ui/components/status-pill";
import { cn } from "@ctxmoor/ui/lib/utils";
import { KeyRound, Lock, RefreshCw, ShieldOff } from "lucide-react";

export type BrokerCredentialStatus = "active" | "expiring" | "revoked";

export interface BrokerCredential {
	id: string;
	name: string;
	/** Handle such as `ctx_live_9f2a1c7b`; never a secret value. */
	handle: string;
	scopes: string[];
	ttlSeconds: number;
	status: BrokerCredentialStatus;
	provider?: string;
	requiresApproval?: boolean;
}

export type VaultStatus = "unlocked" | "locked" | "unavailable";

export interface CredentialBrokerProps {
	credentials: BrokerCredential[];
	vaultStatus?: VaultStatus;
	onCreate?: () => void;
	onRotate?: (credential: BrokerCredential) => void;
	onRevoke?: (credential: BrokerCredential) => void;
	className?: string;
}

const STATUS_META: Record<
	BrokerCredentialStatus,
	{ tone: StatusTone; label: string }
> = {
	active: { tone: "healthy", label: "使用中" },
	expiring: { tone: "attention", label: "即将过期" },
	revoked: { tone: "neutral", label: "已撤销" },
};

const VAULT_META: Record<VaultStatus, { label: string; className: string }> = {
	unlocked: {
		label: "钥匙串已解锁 · 主密码只在本机",
		className: "text-emerald-600 dark:text-emerald-300",
	},
	locked: {
		label: "钥匙串已锁定 · 请在本机解锁后再签发",
		className: "text-amber-600 dark:text-amber-300",
	},
	unavailable: {
		label: "钥匙串不可用 · 当前只能查看句柄",
		className: "text-rose-600 dark:text-rose-300",
	},
};

export function formatTtl(seconds: number): string {
	if (seconds % 86400 === 0) {
		return `${seconds / 86400}d`;
	}
	if (seconds % 3600 === 0) {
		return `${seconds / 3600}h`;
	}
	return `${Math.max(1, Math.round(seconds / 60))}m`;
}

function CredentialBroker({
	credentials,
	vaultStatus = "unlocked",
	onCreate,
	onRotate,
	onRevoke,
	className,
}: CredentialBrokerProps) {
	const vault = VAULT_META[vaultStatus];

	return (
		<div data-slot="credential-broker" className={cn("space-y-3", className)}>
			<div className="flex items-start justify-between gap-3">
				<div className="flex min-w-0 items-center gap-2">
					<span className="border-border/60 bg-card/50 grid size-7 place-items-center rounded-lg border">
						<Lock className="size-3.5 text-cyan-500 dark:text-cyan-300" />
					</span>
					<p className={cn("truncate text-[11px]", vault.className)}>
						{vault.label}
					</p>
				</div>
				<span className="shrink-0 rounded-full border border-cyan-400/25 bg-cyan-400/10 px-2 py-0.5 text-[10px] font-medium text-cyan-700 dark:text-cyan-300">
					0 明文上云
				</span>
			</div>

			{credentials.length === 0 ? (
				<div className="border-border/50 bg-card/20 rounded-xl border border-dashed p-5 text-center">
					<p className="text-muted-foreground text-xs">
						还没有本地凭据。明文只在写入本机钥匙串时经过一次，不进入返回值与日志。
					</p>
				</div>
			) : (
				<ul className="space-y-1.5">
					{credentials.map((credential) => {
						const status = STATUS_META[credential.status];
						return (
							<li
								key={credential.id}
								className="border-border/40 bg-card/25 flex items-center gap-3 rounded-xl border px-3 py-2.5"
							>
								<span className="border-border/50 bg-background/40 grid size-8 shrink-0 place-items-center rounded-lg border">
									<KeyRound className="text-muted-foreground size-3.5" />
								</span>
								<div className="min-w-0 flex-1">
									<div className="flex items-center gap-2">
										<span className="text-foreground/90 truncate text-xs font-medium">
											{credential.name}
										</span>
										{credential.requiresApproval ? (
											<span className="text-muted-foreground shrink-0 text-[10px]">
												· G3 审批
											</span>
										) : null}
									</div>
									<div className="text-muted-foreground mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px]">
										<span className="text-foreground/70 font-mono">
											{credential.handle}
										</span>
										<span aria-hidden="true">·</span>
										<span className="font-mono">
											{credential.scopes.join(" · ")}
										</span>
									</div>
								</div>
								<span className="text-muted-foreground shrink-0 font-mono text-[10.5px]">
									{formatTtl(credential.ttlSeconds)}
								</span>
								<StatusPill tone={status.tone}>{status.label}</StatusPill>
								{credential.status !== "revoked" ? (
									<div className="flex shrink-0 items-center gap-1">
										{onRotate ? (
											<Button
												variant="ghost"
												size="icon-xs"
												aria-label={`轮换 ${credential.name}`}
												title="轮换：旧句柄立即失效"
												onClick={() => onRotate(credential)}
											>
												<RefreshCw />
											</Button>
										) : null}
										{onRevoke ? (
											<Button
												variant="ghost"
												size="icon-xs"
												aria-label={`撤销 ${credential.name}`}
												title="撤销：删除钥匙串项并保留审计"
												onClick={() => onRevoke(credential)}
											>
												<ShieldOff />
											</Button>
										) : null}
									</div>
								) : null}
							</li>
						);
					})}
				</ul>
			)}

			<div className="flex items-center justify-between gap-2">
				<p className="text-muted-foreground text-[10.5px]">
					句柄不是密钥，不能反推明文；轮换后旧句柄立即失效。
				</p>
				{onCreate ? (
					<Button variant="outline" size="sm" onClick={onCreate}>
						<KeyRound />
						新建凭据
					</Button>
				) : null}
			</div>
		</div>
	);
}

export { CredentialBroker };
