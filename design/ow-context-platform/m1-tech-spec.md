# ctxmoor Context OS · M1 工程 Spec v1.0

| 项 | 内容 | 状态 |
| --- | --- | --- |
| 范围 | M1 纳管 MVP：本机扫描 → 能力/凭据注册 → Grant → 场景包 → 本地 MCP 网关 → 审计回放 | ✅ 本文唯一范围 |
| 上游 | `requirements-brief.md` v7.1、`architecture.md` v2.0、`design-spec.md`、`prototype/index.html` v7.1 | ✅ 已对齐 |
| 决策依据 | Brief §14 决策 1–8（macOS、L0 90/30 天、模板跨人格可复制、Lease 按任务重签） | ✅ 已拍板 |
| 现状 | 仓库无任何 M1 产品代码、无测试、无 CI；`apps/server` 为云端 Hono + Neon PG，不作本地数据面 | ✅ 已勘察 |
| 日期 | 2026-12-03 | ✅ 当前 |

> 本文是研发唯一工程契约。Brief 管「要什么」，本文管「在哪写、怎么接、存成什么」。冲突时先改本文再写代码。

---

## 1. 目标与非目标

### 1.1 M1 必须跑通的垂直切片

1. 所有者在 macOS 上启动 daemon，浏览器打开控制台，10 分钟内完成：扫描本机 Agent → 勾选能力 → 设置最小授权 → 生成首个场景包 → 用已有 Agent 发起一次受控 MCP 调用。
2. 一次**越权调用被阻断**并可在审计中回放（拒绝也留证据）。
3. 断网时除模型推理外全部可用；云端只承担身份。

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
| D-06 | 本机身份 | 首启生成 owner token 存 Keychain；控制台 localhost 会话用它；Agent 用独立 Agent Key | M1 单机单所有者，不引入云端登录作为本地调用前置 |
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
  src/routers/            tRPC：scan / capabilities / grants / credentials / packs / leases / audit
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
| daemon tRPC | `http://127.0.0.1:8787/trpc` | 控制台专用，owner token |
| daemon MCP | `http://127.0.0.1:8787/mcp` | Agent 专用，Agent Key |
| daemon 健康 | `http://127.0.0.1:8787/healthz` | 无鉴权，返回版本与 DB 状态 |
| Web dev | `http://localhost:3001` | `VITE_CTXMOOR_DAEMON_URL=http://127.0.0.1:8787` |
| 数据与密钥 | `~/.ctxmoor/`、macOS Keychain | 不进仓库、不进云端 |

约束：daemon 只绑回环地址；`auth.example.com` 不参与本地调用链；断网时扫描、授权、打包、MCP、审计全部可用。

---

## 5. 数据模型（SQLite，12 表）

通用列：`id TEXT PRIMARY KEY`（`前缀_ULID`）、`created_at INTEGER`、`updated_at INTEGER`。状态列用 TEXT + zod 枚举校验。所有含凭据的表**禁止出现明文列**。

| 表 | 关键列 | 说明 |
| --- | --- | --- |
| `scan_runs` | id, started_at, finished_at, agents_found, skills_found, mcp_found, status, error | 一次本机扫描的证据 |
| `agent_clients` | id, kind(qoder/claude_code/codex), name, version, config_path, api_key_hash, status(active/paused), last_seen_at | 发现的 Agent；api_key 只存哈希 |
| `skill_packs` | id, name, version, source_path, manifest_json, compatible_agents_json, eval_status(untested/passed/failed), status | 版本不可变，变更插新行 |
| `mcp_servers` | id, name, transport(stdio/http), endpoint, command_json, tools_json, health, credential_id, owner_agent_id, status | 工具清单来自声明或探测 |
| `credential_bindings` | id, provider, keychain_service, keychain_account, handle_prefix, scopes_json, ttl_seconds, rotation_due_at, status | 只存 Keychain 定位符 |
| `agent_grants` | id, agent_id, capability_type(skill/mcp/credential), capability_id, mode(allow/readonly/draft/deny), scopes_json, expires_at, status, version | 默认 deny；撤销即时生效 |
| `tool_grants` | id, grant_id, server_id, tool_name, mode, scopes_json, expires_at | 不得超过所属 AgentGrant |
| `context_packs` | id, task, persona, template_id, scopes_json, capability_refs_json, grant_ids_json, policy_json, ttl_seconds, token_budget, status(draft/preview/active/expired/revoked) | 生效必须带 TTL 与 scope |
| `runtime_leases` | id, agent_id, pack_id, grant_ids_json, tool_grant_ids_json, credential_refs_json, scopes_json, token_hash, expires_at, status, used_at | 绑定授权集合，不可转移 |
| `activation_evidence` | id, trace_id, pack_id, lease_id, kind(load/cite/call/deny/writeback), ref, result, occurred_at | 激活与拒绝都落此表 |
| `action_requests` | id, agent_id, action_type, target, payload_json, risk_level(g1/g2/g3), status, decided_by, decided_at | 等级由策略计算，Agent 不可自改 |
| `audit_events` | id, request_id, actor, policy_json, evidence_ref, result, trace_id, occurred_at | 追加写，不更新 |

不变量（落库层强制）：`agent_grants` 与 `tool_grants` 的 scope 只能收窄（更新前由 `packages/core/policy.ts` 校验）；`audit_events`、`activation_evidence` 只追加；`runtime_leases` 过期后不可再用；`skill_packs` / `mcp_servers` 同 (name, version) 唯一。

---

## 6. 模块契约

### 6.1 `packages/core`

```ts
// 有效授权：五者交集，任何一步为空即拒绝
export function effectiveGrant(input: {
  packScopes: Scope[]; capabilityGrant: Grant; toolGrant?: ToolGrant;
  credentialScope?: Scope[]; actionPolicy: Policy;
}): EffectiveGrant; // { allowed: boolean; scopes: Scope[]; reasons: string[] }

export function classifyAction(a: ActionInput): "g1" | "g2" | "g3";
// 内部可逆=g1；系统写入可回滚=g2；外部可见/不可逆/敏感=g3

export function narrowScopes(parent: Scope[], child: Scope[]): Scope[]; // 超集校验失败即抛错
export function redact(text: string): string; // 手机号/邮箱/token/密钥模式
```

纯函数、无 IO、100% 单测覆盖上述四个函数。

### 6.2 daemon tRPC router（控制台，owner token）

| Router | 方法 | 说明 |
| --- | --- | --- |
| `scan` | `start` / `status` / `result` | 触发扫描、轮询进度、返回候选清单 |
| `capabilities` | `list` / `register` / `evaluate` / `deprecate` | Skills 与 MCP 注册；未评测不得授权生产 |
| `grants` | `matrix` / `upsert` / `revoke` / `diff` | 授权矩阵与最小授权 diff |
| `credentials` | `create` / `rotate` / `revoke` / `list` | 只返回句柄、scope、TTL |
| `packs` | `create` / `preview` / `activate` / `revoke` / `get` | preview 返回有效授权交集与 token 估算 |
| `leases` | `issue` / `revoke` / `list` | 任务级短时许可 |
| `audit` | `query` / `replay(traceId)` | 回放含拒绝事件 |

### 6.3 服务边界

- **Scanner**：只读配置与元数据，不读聊天正文、不读密钥值；产出 `scan_runs` + 候选记录。
- **Registry**：注册是授权前置；未注册能力在 MCP 网关不可见。
- **Broker**：`create` 时把明文写入 Keychain 后即丢弃；任何返回值、日志、异常消息不得含明文。
- **PackCompiler**：输入任务与人格模板，输出 Pack + 有效授权交集 + 脱敏后的能力清单。
- **LeaseIssuer**：只在 Pack active 且授权交集非空时签发；默认 TTL 30 分钟，上限 24 小时。
- **AuditWriter**：同步写入，失败则整个调用失败（宁可拒绝也不丢审计）。

---

## 7. MCP 网关

### 7.1 M1 实现的 5 个工具

| 工具 | 入参要点 | 行为 |
| --- | --- | --- |
| `capability.search` | query, packId? | 只返回当前 Agent 授权交集内的 Skill / MCP 工具 |
| `capability.request` | capabilityId, scopes, ttl, reason | 生成 G2/G3 动作请求，不直接放权 |
| `context.pack` | packId 或 task | 读取或生成 Pack；返回脱敏清单与 lease 句柄 |
| `action.request` | actionType, target, payload | 按 `classifyAction` 分级；G3 进入待审批 |
| `action.status` | requestId | 返回动作状态与结果 |

M2 的 4 个只读工具本轮不注册，避免空实现误导 Agent。

### 7.2 鉴权与错误语义

- `Authorization: Bearer ctx_agent_<secret>`；daemon 按哈希匹配 `agent_clients`，paused 即拒。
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
| `/context/capabilities` | 能力与权限 | capabilities、credentials、grants.matrix |
| `/context/packs` | 场景包 | packs.preview（有效授权交集、token 预算） |
| `/context/audit` | 审计回放 | audit.query / replay |

要求：每屏空/错/载三态；页面不出现明文凭据；状态色同时配文案；授权矩阵为 Agent × 能力的 允许/只读/草稿/未授权 四态。组件按 design-spec §9 新增 `capability-registry`、`grant-matrix`、`credential-broker`、`effective-grant`，统一放 `packages/ui/src/components/`（单主修改）。

---

## 11. 安全红线（代码评审必查）

1. 任何日志、异常、DB 列、MCP 返回值不得含凭据明文、Cookie、Token。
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

1. 启动临时 daemon（测试 DB + file vault），注入三套扫描 fixtures。
2. 模拟所有者：扫描 → 注册 2 个 Skill + 1 个 MCP → 给 Qoder 授权只读、Claude Code 草稿、Codex 不授权。
3. 创建 Pack「准备周三客户会」→ preview 显示有效授权交集 → activate（30 分钟 TTL）→ 签发 Lease。
4. 用 Qoder Agent Key 调 `context.pack` 成功；用 Codex Agent Key 调同一工具被拒且产生 deny 证据。
5. 撤销 Grant 后 Qoder 再调被拒；过期 Lease 再调被拒。
6. `audit.replay(traceId)` 能按时间序还原上述每一步。
7. 计时：全新环境从启动 daemon 到首次受控调用 ≤ 10 分钟（真机演练记录）。

### 12.3 真机门禁（不在执行器完成）

本机 macOS 上跑一次真实三客户端扫描 + 真实 Keychain 读写 + 一次真实 MCP 客户端握手；执行器只用 fixtures。真机证据截图与日志由本机验收票回填。

---

## 13. WBS 与并行拆分

总票：`CTX-1 M1 纳管 MVP 端到端`。阶段屏障：Stage 2 全部依赖 Stage 1；Stage 3 按标明依赖；Stage 4 依赖全部。

| 票 | 阶段 | 内容 | 主要产出 | 依赖 | 并行 |
| --- | --- | --- | --- | --- | --- |
| CTX-2 | S1 | 地基：packages/core、daemon 骨架、SQLite schema/迁移、测试基建、根配置 | packages/core、apps/daemon、根 package.json/turbo/lockfile | 无 | 独占（共享文件单主） |
| CTX-3 | S2 | 三客户端扫描适配器 + fixtures + scan router | scanner/*、scan router、fixtures | CTX-2 | 并行 A |
| CTX-4 | S2 | 注册表 + Grant/ToolGrant + 凭据 broker + 授权矩阵 API | capabilities/grants/credentials routers、broker | CTX-2 | 并行 B |
| CTX-5 | S2 | Pack 编译 + Lease + 审计与激活证据写入 | packs/leases/audit routers、services | CTX-2 | 并行 C |
| CTX-6 | S2 | Web 6 屏 + UI 新组件（先用 core 类型 + mock client） | routes/context/*、packages/ui 新组件 | CTX-2 | 并行 D |
| CTX-7 | S3 | MCP 网关 + Agent Key 鉴权 + 限流 + 拒绝留证 + 接入片段生成 | mcp/*、agent auth | CTX-4、CTX-5 | 串行集成 |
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
