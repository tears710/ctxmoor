# ctxmoor Context OS · M1 工程 Spec v1.1

| 项 | 内容 | 状态 |
| --- | --- | --- |
| 范围 | M1 纳管 MVP：本机扫描 → 能力/凭据注册 → Grant → 场景包 → 本地 MCP 网关 → 审计回放 | ✅ 本文唯一范围 |
| 上游 | `requirements-brief.md` v7.1、`architecture.md` v3.0、`design-spec.md`、`prototype/index.html` v7.1 | ✅ 已对齐 |
| 决策依据 | Brief §14 决策 1–8（macOS、L0 90/30 天、模板跨人格可复制、Lease 按任务重签） | ✅ 已拍板 |
| 现状 | S01/S02 已建立 core 契约、12 表本机 SQLite、迁移历史/审计保护、回环 daemon 与隔离测试；所有者绑定、扫描/授权服务、真实 Agent 网关和控制台仍待实现 | 地基已实现，M1 闭环未完成 |
| 修订 | 2026-12-05 · 对齐架构 v3.0：人类登录、请求裁决、版本许可、失效与证据闭环 | 🟡 新增契约待评审 |

> 本文是研发唯一工程契约。Brief 管「要什么」，本文管「在哪写、怎么接、存成什么」。冲突时先改本文再写代码。

---

## 1. 目标与非目标

### 1.1 M1 必须跑通的垂直切片

1. 所有者在 macOS 上启动 daemon，浏览器打开控制台，10 分钟内完成：扫描本机 Agent → 勾选能力 → 设置最小授权 → 生成首个场景包 → 用已有 Agent 发起一次受控 MCP 调用。
2. 一次**越权调用被阻断**并可在审计中回放（拒绝也留证据）。
3. daemon 可离线启动，已绑定 Agent 在本机 Key、Lease 与授权有效时可调用；云端只承担身份。人类访问必须经过 Better Auth，首次登录及无法可信验证会话时不保证控制台写操作离线可用。
4. M1 场景包只装配已授权能力清单，不依赖微信、CRM 或 L0/L1；复制接入片段不算激活。临时能力申请必须有所有者裁决入口，业务外发执行留 M2。

### 1.2 非目标（本轮不写代码）

- L0 / L1 数据采集、Connector Studio、Recipe、C2 浏览器操作员（M2）
- 身份归一、编译词条、人格与评测、团队空间（M2 / M3）
- Windows / Linux、云端多租户、移动端原生 App

### 1.3 与原型/Brief 的有意偏差

| 项 | 原型口径 | M1 实现口径 | 原因 |
| --- | --- | --- | --- |
| MCP 工具数 | 9 个已暴露 | 只实现 5 个（§7.1），其余 4 个随 M2 | `context.search` / `entity.get` / `timeline.query` / `memory.claim` 依赖 L0/L1 |
| 控制台屏数 | 12 主屏 | 6 屏真实数据（§10），其余保留静态原型 | 纳管闭环优先 |
| 数据库 | 未指定 | 本地 SQLite，不复用 Neon | 本地优先、离线可用 |

---

## 2. 关键决策（ADR）

| # | 决策 | 结论 | 备选与否决理由 |
| --- | --- | --- | --- |
| D-01 | 本地数据面载体 | 新增 `apps/daemon`：Bun + Hono + tRPC，监听 `127.0.0.1:8787` | 复用 `apps/server` 会把本地数据面绑回云端/Vercel 形态 |
| D-02 | 本地存储 | `bun:sqlite` + Drizzle，库文件 `~/.ctxmoor/ctxmoor.db`，WAL 模式 | Neon PG 需联网；引入 PG 容器违背 10 分钟激活 |
| D-03 | 契约共享 | 新增 `packages/core`：zod schema、类型、纯函数（有效授权、脱敏、策略分级），零运行时副作用 | 类型散落在 daemon/web 会导致漂移；`packages/db` 保持云端不动 |
| D-04 | Agent 接入协议 | MCP Streamable HTTP，`POST /mcp`，Bearer Agent Key | stdio 需要每个 Agent 起子进程，不利于常驻与审计；SSE 旧传输不新做 |
| D-05 | 控制台 | 复用 `apps/web`（Vite + TanStack Router）新增 `/context/*` 路由组，tRPC 指向 daemon | 新起前端应用会重复设计体系；Tauri 打包后置 |
| D-06 | 人类身份与 Agent 授权分离 | 控制台必须通过 Better Auth 会话及本机所有者绑定校验；Owner token 仅可选加固，不替代登录；MCP 使用独立 Agent Key | localhost 不等于可信身份；离线人类会话验证方式待安全评审，不能用本机口令绕过 |
| D-07 | 凭据保管 | macOS Keychain，经 `/usr/bin/security` CLI 调用；测试用 `CTXMOOR_KEYCHAIN_BACKEND=file` | 不引入原生 node 模块，避免 Bun 编译链；file 后端只允许测试 |
| D-08 | 质量门禁 | 引入 `bun test` + `scripts/m1-smoke.ts`；`check-types` + Biome 为底线 | 仓库当前无测试，先补最小可执行门禁而非完整 CI |

---

## 3. 仓库布局

```
packages/core/            新增：契约与纯函数（web 与 daemon 共用）
  src/schema/             zod：agent / capability / grant / pack / lease / audit
  src/policy.ts           有效授权交集、G1/G2/G3 分级、scope 收窄校验
  src/redact.ts           日志与证据脱敏
  src/index.ts
apps/daemon/              新增：本地控制面 + 数据面
  src/index.ts            Hono 入口，仅绑 127.0.0.1
  src/env.ts              varlock 环境（CTXMOOR_DAEMON_*）
  src/db/                 drizzle schema + migrations（SQLite）
  src/routers/            tRPC：owner / agents / scan / capabilities / grants / credentials / packs / leases / actions / audit
  src/scanner/            三个 Agent 适配器 + fixtures
  src/broker/             Keychain 凭据代理
  src/mcp/                MCP Streamable HTTP 网关与工具实现
  src/services/           pack compiler、lease issuer、audit writer
apps/web/src/routes/context/   新增 6 屏（§10）
scripts/m1-smoke.ts       新增：端到端验收脚本
```

**共享文件单主规则**：根 `package.json`、`bun.lock`、`turbo.json`、`packages/ui` 任一文件，同一时刻只允许一张票修改，集中在 T0 或集成票。

---

## 4. 运行拓扑与端口

| 组件 | 地址 | 说明 |
| --- | --- | --- |
| daemon tRPC | `http://127.0.0.1:8787/trpc` | 控制台专用，服务端验证 Better Auth 会话与本机所有者绑定；Owner token 仅可选加固 |
| daemon MCP | `http://127.0.0.1:8787/mcp` | Agent 专用，Agent Key |
| daemon 健康 | `http://127.0.0.1:8787/healthz` | 无鉴权，返回版本与 DB 状态 |
| Web dev | `http://localhost:3001` | `VITE_CTXMOOR_DAEMON_URL=http://127.0.0.1:8787` |
| 数据与密钥 | `~/.ctxmoor/`、macOS Keychain | 不进仓库、不进云端 |

约束：daemon 只绑回环地址；云端身份不参与 Agent 的逐次数据调用链；MCP 依据本机 Key、Grant 与 Lease 校验。控制台不可因回环地址或 Owner token 跳过 Better Auth；离线会话证明及撤销寿命待安全评审，无法可信验证时禁止人类管理写操作。

---

## 5. 数据模型（SQLite，12 表）

通用列：`id TEXT PRIMARY KEY`（`前缀_ULID`）、`created_at INTEGER`、`updated_at INTEGER`。状态列用 TEXT + zod 枚举校验。所有含凭据的表**禁止出现明文列**。

| 表 | 关键列 | 说明 |
| --- | --- | --- |
| `scan_runs` | id, started_at, finished_at, agents_found, skills_found, mcp_found, status, error | 一次本机扫描的证据 |
| `agent_clients` | id, kind(qoder/claude_code/codex), name, version, config_path, api_key_hash, status(active/paused), last_seen_at | 发现的 Agent；api_key 只存哈希 |
| `skill_packs` | id, name, version, source_path, manifest_json, compatible_agents_json, eval_status(untested/passed/failed), status | 版本不可变，变更插新行 |
| `mcp_servers` | id, name, version, eval_status(untested/passed/failed), transport(stdio/http), endpoint, command_json, tools_json, health, credential_id, owner_agent_id, status | 固定版本与评测；tools_json 包含已评审的工具/凭据必需依赖标记 |
| `credential_bindings` | id, provider, version, keychain_service, keychain_account, handle_prefix, scopes_json, ttl_seconds, rotation_due_at, status | 只存 Keychain 定位符；轮换/撤销推进版本使旧许可失效 |
| `agent_grants` | id, agent_id, capability_type(skill/mcp/credential), capability_id, mode(allow/readonly/draft/deny), scopes_json, expires_at, status, version | 默认 deny；撤销即时生效 |
| `tool_grants` | id, grant_id, server_id, tool_name, version, status, mode, scopes_json, expires_at | 不得超过所属 AgentGrant；版本/状态参与 Lease 失效判断 |
| `context_packs` | id, task_id, task, revision, preview_fingerprint, persona, template_id, scopes_json, capability_refs_json, grant_ids_json, policy_json, ttl_seconds, token_budget, status(draft/preview/active/expired/revoked) | 预览绑定任务、输入与依赖版本，生效必须带 TTL 与 scope |
| `runtime_leases` | id, agent_id, pack_id, pack_revision, grant_ids_json, tool_grant_ids_json, credential_refs_json, dependency_versions_json, scopes_json, token_hash, expires_at, status, used_at | 绑定 Agent、Pack 与依赖版本，不可转移；到期不晚于任一依赖 |
| `activation_evidence` | id, task_id, trace_id, pack_id, lease_id, kind(load/cite/call/deny/writeback), ref, result, occurred_at | 激活与拒绝都落此表；有效任务按 task_id 去重 |
| `action_requests` | id, agent_id, action_type, target, payload_json, payload_hash, scopes_json, policy_version, risk_level(g1/g2/g3), status, expires_at, idempotency_key, decided_by, decided_at | 等级由策略计算；M1 只接受能力申请等本机管理动作；批准绑定内容与有效期 |
| `audit_events` | id, request_id, actor, policy_json, authorization_snapshot_json, evidence_ref, result, trace_id, occurred_at | 追加写；保存脱敏授权/版本快照及回执，不保存密钥或未授权原文 |

不变量（落库层强制）：`agent_grants` 与 `tool_grants` 的 scope 只能在原授权内收窄，扩权必须重新由所有者显式授权；`audit_events`、`activation_evidence` 只追加；`runtime_leases` 过期、撤销或任一依赖版本失效后不可再用；Pack 输入变化使预览指纹失效；`action_requests.idempotency_key` 唯一，改内容创建新请求；`skill_packs` / `mcp_servers` 同 (name, version) 唯一。S01/S02 已生成并验证本机迁移；Scope/身份/审批的业务写服务仍需后续故事接线，不能因数据表存在而标记授权闭环完成。

---

## 6. 模块契约

### 6.1 `packages/core`

```ts
// 资源/动作/时间范围取交集；声明必需的工具或凭据授权缺失即拒绝
export function effectiveGrant(input: {
  packScopes: Scope[]; capabilityGrant: Grant;
  toolRequired: boolean; toolGrant?: ToolGrant;
  credentialRequired: boolean; credentialScope?: Scope[]; actionPolicy: Policy; now: number;
}): EffectiveGrant; // { allowed: boolean; scopes: Scope[]; reasons: string[] }

export function classifyAction(a: ActionInput): "g1" | "g2" | "g3";
// 内部可逆=g1；系统写入可回滚=g2；外部可见/不可逆/敏感=g3

export function narrowScopes(parent: Scope[], child: Scope[]): Scope[]; // 超集校验失败即抛错
export function redact(text: string): string; // 手机号/邮箱/token/密钥模式
```

纯函数、无 IO、100% 单测覆盖上述四个函数。必需标记来自已评测的能力/工具声明，不接受 Agent 自报；`actionPolicy` 是判定谓词而非 Scope 集合。无工具/凭据依赖则不参与交集，必需但缺失则拒绝。网关另行校验 Agent Key、Pack/Lease、依赖版本、期限和必要批准，人工批准也不绕过 Scope。

### 6.2 daemon tRPC router（Better Auth 所有者会话，本机绑定）

目标入口同源：`/api/auth/*` 仅代理身份服务，`/trpc/*` 经 daemon 所有者守卫；Web dev 使用同源代理，不依赖跨 hostname 自动发送 Cookie。服务端验证 Better Auth 会话并取 userId，与持久的本机所有者绑定匹配；不信前端 userId。首次绑定必须有已验证会话及本机交互确认，不能自动认领；写请求校验 Origin 与 CSRF。身份服务只收到必要认证信息，不收到业务正文或工具参数。M1 无法验证会话即拒绝管理写操作；离线登录不在本轮实现。绑定协议与代理方式是待安全评审的目标契约，本轮不修改配置。

| Router | 方法 | 说明 |
| --- | --- | --- |
| `owner` | `status` / `bind` | 已验证 Better Auth 会话后查询/首次绑定本机所有者；bind 需本机交互确认，其他控制方法另需匹配绑定 |
| `agents` | `register` / `list` / `pause` / `resume` / `rotateKey` / `revokeKey` | 所有者 Agent 管理；Key 哈希、状态、关联 Lease 失效与审计事务提交；恢复不复活已吊销 Key 或旧许可 |
| `scan` | `start` / `status` / `result` | 触发扫描、轮询进度、返回候选清单 |
| `capabilities` | `list` / `register` / `evaluate` / `deprecate` | Skills 与 MCP 注册；未评测不得授权生产 |
| `grants` | `matrix` / `upsert` / `revoke` / `diff` | 授权矩阵与最小授权 diff |
| `credentials` | `create` / `rotate` / `revoke` / `list` | 只返回句柄、scope、TTL |
| `packs` | `create` / `preview` / `activate` / `revoke` / `get` | preview 返回有效授权交集与 token 估算 |
| `leases` | `issue` / `revoke` / `list` | 任务级短时许可，绑定依赖版本与最早到期时间 |
| `actions` | `list` / `get` / `decide` / `revoke` | M1 能力申请的所有者队列；批准/拒绝/编辑返回明确状态，批准不越上层授权 |
| `audit` | `query` / `replay(traceId)` | 回放含拒绝与撤销事件，只读历史，不重新执行 |

### 6.3 服务边界

- **Scanner**：只读配置与元数据，不读聊天正文、不读密钥值；产出 `scan_runs` + 候选记录。
- **Registry**：注册是授权前置；未注册能力在 MCP 网关不可见。
- **AgentLifecycle**：所有者登记/暂停/恢复/轮换或吊销 Key；仅存哈希，状态和关联 Lease 回收与审计在同一事务提交；失败不部分生效，不控制外部进程。
- **Broker**：`create` 时把明文写入 Keychain 后即丢弃；任何返回值、日志、异常消息不得含明文。
- **PackCompiler**：输入任务与人格模板，输出 Pack + 有效授权交集 + 脱敏后的能力清单。
- **LeaseIssuer**：只在 Pack active、预览指纹有效且授权交集非空时签发；绑定 Agent 与全部依赖版本，默认 TTL 30 分钟，上限 24 小时且不得晚于任一依赖到期时间。
- **OwnerDecision**：校验所有者会话、本机绑定、有效期与请求哈希；批准能力申请时，在已评测声明和所有者策略上限内显式创建/更新 Grant 版本，记录旧/新 diff，并撤销依赖旧版本的 Lease。Grant 变更、请求结果与裁决审计在同一 SQLite 事务提交，失败不放权；幂等重复裁决返回原结果。响应含新 grantId/version、失效 leaseId 和 traceId，不含 token。旧 Pack/Lease 不自动扩权，Agent 必须重新预览取包。修改内容生成新请求。
- **AuditWriter**：调度前同步写请求、权限和裁决，失败不执行；调度后记录真实回执，结果落账不确定标记 `unknown` 并核对，不盲目重发。M1 仅本机管理变更，外部副作用与回执随 M2。

---

## 7. MCP 网关

### 7.1 M1 实现的 5 个工具

| 工具 | 入参要点 | 行为 |
| --- | --- | --- |
| `capability.search` | query, packId? | 只返回当前 Agent 授权交集内的 Skill / MCP 工具 |
| `capability.request` | capabilityId, scopes, ttl, reason | 生成 G2/G3 动作请求，不直接放权 |
| `context.pack` | packId 或 task | 读取或生成 Pack；返回脱敏清单与 lease 句柄 |
| `action.request` | actionType, target, payload, idempotencyKey | M1 仅能力申请等本机管理动作；风险由策略计算；业务外发/系统写入返回 `not_available_in_phase` |
| `action.status` | requestId | 返回请求、裁决、执行、回执的独立状态；只允许查询本 Agent 的请求 |

M2 的 4 个只读工具本轮不注册，避免空实现误导 Agent。

### 7.2 鉴权与错误语义

- `Authorization: Bearer ctx_agent_<secret>`；daemon 按哈希匹配 `agent_clients`，paused/吊销即拒。它证明 Agent 身份，不等于具体能力授权。
- `initialize` / `tools/list` 校验有效 Agent Key，只返回最小平台工具元数据。`capability.search` 只查授权内能力；`capability.request`、能力类 `action.request` 可申请尚未授权的已注册能力，但只生成待裁决请求，不读取或执行目标能力；`action.status` 只读本 Agent 请求的最小状态。申请路径仍需平台申请行为的允许策略/授权，但不以目标消费 Grant 或 Lease 为前置，避免审批无法启动；允许申请不等于允许消费。
- `context.pack` 是取包/签发入口，不要求先持有 Lease；必须有该平台工具的显式授权，并按当前能力、工具、凭据、任务 Scope 与有效期校验后签发。平台工具由内置 MCP 能力声明登记，同样默认拒绝。
- 需要消费许可的运行时调用在工具参数中携带 `leaseToken`，同时保持 Agent Key 鉴权；网关验证绑定 Agent、Pack revision、依赖版本与有效期。`context.pack` 返回 opaque Lease token 与脱敏许可元数据，日志、审计和异常必须移除原 token，仅保存 leaseId/哈希。M2 数据读取/外部动作同样使用此许可契约。
- `not_available_in_phase` 明确表示 M1 未提供业务外发/系统写入；缺必需授权、过期、版本失效与待审批分别返回原因，不伪装为可执行。
- 每次调用重新计算有效授权并校验 Lease，不缓存权限。
- 错误码：`UNAUTHENTICATED`（key 无效）、`DENIED`（越权/未注册/暂停）、`LEASE_EXPIRED`、`PACK_EXPIRED`、`RATE_LIMITED`、`NOT_FOUND`。
- 拒绝必须同时写 `activation_evidence(kind=deny)` 与 `audit_events`，带 traceId。
- 默认限流：每 Agent 60 次/分钟，可配置。

### 7.3 Agent 侧接入样例

```json
{ "mcpServers": { "ctxmoor": { "type": "http", "url": "http://127.0.0.1:8787/mcp",
  "headers": { "Authorization": "Bearer ctx_agent_..." } } } }
```

daemon 只负责生成片段，由所有者确认后写入 Agent 配置；不静默改 Agent 配置。

---

## 8. 扫描适配器

| Agent | 读取路径 | 提取内容 |
| --- | --- | --- |
| Qoder | `~/.qoder/settings.json`（`mcpServers`，已核实生效）、`~/.qoder/skills/` | MCP 名称/传输/命令/禁用标记、Skill 清单与版本 |
| Claude Code | `~/.claude.json`、`~/.claude/settings.json`、`~/.claude/skills/` | 同上 |
| Codex | `~/.codex/config.toml`（`mcp_servers`）、`~/.codex/AGENTS.md` | MCP 清单、代理说明哈希 |

规则：

1. 只读，绝不写这些文件；不读取 `auth.json`、token、cookie 等敏感文件。
2. `disabled` 仅作提示，不作为唯一判定（Qoder 实测 disabled 仍可能加载）。
3. 适配器输入为「目录抽象 + 文件读取接口」，单测用 `apps/daemon/src/scanner/__fixtures__/{qoder,claude_code,codex}/` 三套样本；真机路径只在集成测试注入。
4. 配置版本漂移只记录 `config_hash` 变化并生成提示，不自动修复。
5. 扫描超时 10 秒/客户端，单客户端失败不影响其他客户端。

---

## 9. 凭据与钥匙串

- service 命名 `com.ctxmoor.<provider>`，account 为 `credential_bindings.id`。
- 句柄显示格式 `ctx_live_<8位随机>` / `ctx_test_<8位随机>`；句柄不是密钥，不能反推。
- `create`：控制台输入明文 → daemon 写 Keychain → 返回句柄；明文不进入返回值、日志、DB、Pack。
- `rotate`：写入新值后旧句柄立即失效，进行中的 Lease 在下一调用被拒。
- `revoke`：删除 Keychain 项并标记状态；保留审计。
- 测试后端 `file`：明文 base64 存 `~/.ctxmoor/test-vault/`，仅在 `NODE_ENV=test` 或 smoke 脚本启用，启动时打印醒目警告。

---

## 10. Web 控制台（6 屏真实数据）

路由组 `apps/web/src/routes/context/`，复用 `packages/ui` 的 `glass-panel/card/row/nav` 与 shadcn 组件，主题沿用 `:root` / `.dark`。

| 路由 | 屏 | 数据来源 |
| --- | --- | --- |
| `/context/onboarding` | 首次激活（4 步） | scan / grants.diff / packs / leases |
| `/context` | 驾驶舱 | audit、packs、capabilities、grants 聚合 |
| `/context/agents` | Agent 接入 | scan.result、agent_clients |
| `/context/capabilities` | 能力与权限（含能力申请裁决队列） | capabilities、credentials、grants.matrix、actions |
| `/context/packs` | 场景包 | packs.preview（有效授权交集、token 预算） |
| `/context/audit` | 审计回放 | audit.query / replay |

要求：每屏空/错/载三态；页面不出现明文凭据；状态色同时配文案；授权矩阵为 Agent × 能力的 允许/只读/草稿/未授权 四态。组件按 design-spec §9 新增 `capability-registry`、`grant-matrix`、`credential-broker`、`effective-grant`，统一放 `packages/ui/src/components/`（单主修改）。

---

## 11. 安全红线（代码评审必查）

1. 任何日志、异常、DB 列、MCP 返回值不得含供应商密钥、Cookie 或上游 access/refresh token 明文；本机生成的 opaque Lease token 只交给绑定 Agent，DB 存哈希，日志/审计/异常移除原 token。
2. 扫描只读；不写 Agent 配置除非所有者显式确认。
3. 外部文件内容一律视为不可信数据，不得改变授权、策略与代码路径。
4. 默认拒绝：未注册、未授权、过期、暂停、越 scope 全部拒绝且留证。
5. daemon 不绑 0.0.0.0，不开远程调试端口。
6. 真机密钥只允许在本机由所有者输入；测试与 CI 用 file 后端假值。

---

## 12. 测试与验收

### 12.1 分层

| 层 | 内容 | 通过线 |
| --- | --- | --- |
| 单元 | core 四纯函数、scanner fixtures、broker file 后端、pack compiler | 新增代码分支覆盖关键路径，无跳过用例 |
| 集成 | daemon tRPC 全流程（临时 SQLite）、MCP 工具鉴权与拒绝 | 5 工具正例 + 每类拒绝反例 |
| E2E | `scripts/m1-smoke.ts` | 见 §12.2，全绿 |
| 静态 | `bun run check-types`、Biome、红线 grep（无明文模式入库） | 全绿 |

### 12.2 smoke 场景（端到端验收脚本）

1. 启动临时 daemon（测试 DB + file vault），注入三套扫描 fixtures；所有者会话用明确的 Better Auth 测试桩，本机 Owner token 不替代登录。未登录/Agent Key 请求控制接口均拒绝。
2. 模拟所有者：扫描 → 注册并评测 2 个 Skill + 1 个 MCP → 给 Qoder 授权只读、Claude Code 草稿、Codex 不授权。
3. 无业务来源创建能力 Pack「准备本次受控任务」→ preview 显示有效授权与依赖版本 → activate（30 分钟 TTL）→ 签发不晚于依赖到期的 Lease；空任务或修改后的旧预览不能激活。
4. 用 Qoder Agent Key 调 `context.pack` 成功；用 Codex Agent Key 调同一工具被拒且产生 deny 证据；复制配置不产生成功激活。
5. 撤销 Grant、暂停 Agent、吊销 Key、轮换凭据或到期后，关联旧 Lease 再调均被拒；其他 Agent 无关授权不受影响。
6. 发起能力申请 → 所有者查看/批准/编辑/拒绝 → 状态可查询；批准事务生成 Grant 版本、失效旧 Lease 并留证；重新取包后权限符合批准范围，旧许可不自动扩权。重复裁决幂等，事务失败不放权，改内容或到期后旧批准无效；请求外部发送返回 `not_available_in_phase`。
7. 调度前审计不可用时不执行；`audit.replay(traceId)` 按时间序还原调用、拒绝、裁决与撤销，不重新执行。
8. 计时：全新环境完成 Better Auth 登录后到首次受控调用 ≤ 10 分钟；记录登录与本机激活耗时，不隐藏登录失败。

### 12.3 真机门禁（不在执行器完成）

本机 macOS 上跑一次真实三客户端扫描 + 真实 Keychain 读写 + 一次真实 MCP 客户端握手；执行器只用 fixtures。真机证据截图与日志由本机验收票回填。

---

## 13. WBS 与并行拆分

总票：`CTX-1 M1 纳管 MVP 端到端`。能力待办与精确依赖见 [`m1-dispatch.md`](./m1-dispatch.md)、[`product-backlog.json`](./product-backlog.json) 的 R01–R12/S01–S23 与 S12A。Stage 2 基础服务可并行；能力申请裁决在 Grant、Lease、审计基础就绪后集成；真实 UI/联调与 Stage 4 验收依赖对应故事。CTX 票是容器，不能把整张 CTX-4/CTX-5 互设依赖形成循环。

| 票 | 阶段 | 内容 | 主要产出 | 依赖 | 并行 |
| --- | --- | --- | --- | --- | --- |
| CTX-2 | S1 | S01–S03：共享契约、daemon、SQLite、测试基建、Better Auth 所有者守卫/绑定 | packages/core、apps/daemon、根配置及同源入口 | H0 身份契约确认；精确依赖见 S 故事 | 独占（共享文件单主） |
| CTX-3 | S2 | 三客户端扫描适配器 + fixtures + scan router | scanner/*、scan router、fixtures | CTX-2 | 并行 A |
| CTX-4 | S2 基础 / S3 裁决 | S05–S07 注册/授权/凭据；S11 能力申请与 Grant 生效事务 | capabilities/grants/credentials/actions routers、broker | CTX-2；S11 另需 CTX-5 的 S09/S10 | 基础并行 B，裁决后接 |
| CTX-5 | S2 | S08–S10 包、版本化 Lease、审计与激活证据 | packs/leases/audit routers、services | CTX-2；先用固定契约假依赖，最终接 CTX-4 基础接口 | 并行 C |
| CTX-6 | S2 mock / S3 实接 | S14–S21 六主屏及页内凭据/能力裁决；mock 不算完成 | routes/context/*、packages/ui 新组件 | CTX-2 起步；真实验收依赖对应 S 故事 API | 并行 D，分故事验收 |
| CTX-7 | S3 | S12A Agent 管理事务；S12/S13 MCP 守卫、五工具、限流、拒绝与接入 | agents router、mcp/*、agent auth | CTX-4、CTX-5 相关基础服务 | 按 S 依赖串联 |
| CTX-8 | S3 | 端到端串联：onboarding 接真数据、smoke 脚本、README 启动说明 | scripts/m1-smoke.ts、联调修复 | CTX-3、CTX-6、CTX-7 | 串行集成 |
| CTX-9 | S4 | 三层验收 + 红线扫描 + 报告 + 真机演练安排 | artifacts/m1-acceptance.md | CTX-8 | 验收 |

### 每票 DoD

- 分支 `feature/CTX-<n>-<slug>`，不直接推 main；提交信息含票号。
- 附带单元/集成测试；`check-types` 与 Biome 通过。
- 不修改非本票范围的共享文件；确需修改先在总票评论声明。
- 完成后在票内贴：变更文件清单、测试输出、接口/ schema 变更点、遗留风险。
- 禁止把真实个人数据、密钥、内网地址写入仓库或票评论。

### 建议分工

| 角色 | 负责 |
| --- | --- |
| 架构/lead | CTX-1 总票、CTX-2 地基、CTX-7 集成、裁决契约变更 |
| 开发 A | CTX-3 扫描 |
| 开发 B | CTX-4 授权与凭据 |
| 开发 C | CTX-5 Pack/Lease/审计 |
| 前端 | CTX-6 控制台 |
| 质量门禁 | CTX-9 验收；CTX-8 配合 |
| 本机（所有者） | 真机门禁与 10 分钟计时 |

---

## 14. 与 Brief 的追溯

| Brief 需求 | 本文落点 |
| --- | --- |
| FR-CK-07 首次激活 | §1.1、§10 onboarding、§12.2 步骤 7 |
| J7 多 Agent 能力纳管 | §6、§8、§10 capabilities |
| FR-CP-01/02/05/09/10 场景包 | §5 context_packs、§6 PackCompiler、§7 context.pack |
| 有效授权交集 | §6.1 effectiveGrant、§7.2 |
| 凭据句柄化 / 轮换撤销 | §9 |
| G1/G2/G3 与动作审批 | §6.1 classifyAction、§7 action.* |
| 激活证据与审计回放 | §5 两表、§6 AuditWriter、§12.2 步骤 6 |
| 部署边界 / 离线可用 | D-01/02/06、§4 |
| M1 验收「2 个 Agent ≤ 10 分钟、越权必阻断」 | §12.2 步骤 4、7 |

---

## 15. 风险与开放点

| 风险 | 处理 |
| --- | --- |
| 三客户端配置格式随版本变化 | fixtures + config_hash 漂移提示；不自动修复 |
| Bun 对 MCP SDK / Drizzle SQLite 的兼容性 | CTX-2 先做一个最小 MCP 握手与一次迁移验证再放量 |
| 无测试传统导致门禁被绕过 | 验收票必须附原始测试输出；缺证据不通过 |
| 执行器无法验证真机 Keychain 与真实扫描 | 真机门禁留本机，不以 fixtures 结果冒充 |
| 多票并发改共享文件 | 共享文件单主 + 总票声明制 |
