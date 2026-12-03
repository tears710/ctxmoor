# ctxmoor M1 · Multica 派单底稿

对应 Spec：`design/ow-context-platform/m1-tech-spec.md`（各票引用其章节号）。
仓库：`git@codeup.aliyun.com:62079dfbc5006adb19fe8314/tears710/better-auth.git`（本地 `.`）。

## 全局约定（写进每张票）

- 先读 `design/ow-context-platform/m1-tech-spec.md`，按其契约实现；冲突先评论再改。
- 分支 `feature/CTX-<n>-<slug>`，不推 main，提交信息带票号。
- 测试：`bun test`；交付前 `bun run check-types` 与 Biome 通过。
- 禁止写入真实个人数据、密钥、内网地址；扫描只用 fixtures。
- 共享文件单主：根 package.json / bun.lock / turbo.json / packages/ui 非本票范围不得改，确需改先在 CTX-1 评论声明。
- 完工评论须含：变更文件清单、测试输出、接口或 schema 变更点、遗留风险。

---

## CTX-1（总票，squad，high）

标题：M1 纳管 MVP 端到端（扫描→授权→场景包→MCP→审计）
正文：
按 m1-tech-spec.md 交付垂直切片：10 分钟完成 2 个 Agent 纳管与首次受控调用；越权必阻断且可回放；断网仅降级推理。
本票只承载协调与契约裁决，不直接写业务代码。子票 CTX-2..CTX-9，阶段见 Spec §13。
验收：CTX-9 报告全绿 + 真机门禁（本机另跑）。

## CTX-2（S1 地基，lead，high，阻塞全部）

标题：M1 地基：packages/core + apps/daemon 骨架 + SQLite + 测试基建
正文：
实现 Spec §2 D-01/02/03/08、§3、§5。
1. packages/core：zod schema、policy.ts（effectiveGrant/classifyAction/narrowScopes）、redact.ts，四个纯函数单测。
2. apps/daemon：Bun + Hono + tRPC，仅绑 127.0.0.1:8787，/healthz 可用；drizzle + bun:sqlite，12 表 schema 与迁移（§5）。
3. 最小验证：一次迁移、一次 tRPC 调用、一次 MCP SDK 握手探针（确认 Bun 兼容，Spec §15）。
4. 根 package.json / turbo.json / bun.lock 由本票独占修改；新增 bun test 脚本。
DoD：全局约定 + 上述探针输出贴票。

## CTX-3（S2 并行 A，开发 A）

标题：本机扫描适配器（Qoder / Claude Code / Codex）+ scan router
依赖：CTX-2
正文：
实现 Spec §8、§6.2 scan。
- 三个适配器，文件读取走可注入接口；fixtures 置 apps/daemon/src/scanner/__fixtures__/。
- 只读、不读 auth.json/token/cookie；disabled 只作提示；记录 config_hash 漂移。
- scan.start/status/result，写 scan_runs 与候选；单客户端 10s 超时且互不影响。
DoD：fixtures 单测覆盖三客户端正常/缺文件/坏 JSON/超时；真机路径不硬编码进测试。

## CTX-4（S2 并行 B，开发 B）

标题：能力注册 + Grant/ToolGrant + 凭据 Keychain broker
依赖：CTX-2
正文：
实现 Spec §6.2 capabilities/grants/credentials、§9、§5 相关表。
- 未注册未评测不得授权；授权矩阵四态；scope 只能收窄（用 core.narrowScopes）。
- 凭据只存 Keychain 定位符；security CLI 实现 + file 测试后端；句柄 ctx_live_/ctx_test_。
- 轮换/撤销即时生效；任何返回值与日志不含明文。
DoD：集成测试含「未注册拒绝」「scope 放大被拒」「轮换后旧句柄失效」；红线 grep 无明文。

## CTX-5（S2 并行 C，开发 C）

标题：场景包编译 + RuntimeLease + 审计与激活证据
依赖：CTX-2
正文：
实现 Spec §6.2 packs/leases/audit、§6.3 PackCompiler/LeaseIssuer/AuditWriter。
- Pack 状态机 草稿→预览→生效→过期/撤销；preview 输出有效授权交集与 token 估算。
- Lease 绑定 grantIds/toolGrantIds 集合，默认 30 分钟，上限 24h，不可转移。
- 审计同步写，写失败则调用失败；activation_evidence 覆盖 load/cite/call/deny/writeback。
DoD：集成测试含过期 Pack、过期 Lease、撤销后不可用、replay 时间序完整。

## CTX-6（S2 并行 D，前端）

标题：Web 控制台 6 屏（/context/*）+ UI 组件
依赖：CTX-2
正文：
实现 Spec §10；视觉遵循 design-spec.md，复用 glass-* 与 shadcn。
- 路由 onboarding、/context、agents、capabilities、packs、audit。
- packages/ui 新增 capability-registry、grant-matrix、credential-broker、effective-grant（本票独占 packages/ui）。
- 先用 core 类型 + mock client，联调由 CTX-8 完成；每屏空/错/载三态；无明文凭据。
DoD：页面可独立运行（mock）；check-types 通过；附各屏截图。

## CTX-7（S3 集成，lead）

标题：MCP 网关 + Agent Key 鉴权 + 拒绝留证 + 接入片段
依赖：CTX-4、CTX-5
正文：
实现 Spec §7、§6.3。
- Streamable HTTP /mcp；只注册 5 个工具；Bearer ctx_agent_ 鉴权，paused 即拒。
- 每次调用重算有效授权与 Lease，不缓存权限；限流 60/min。
- 错误码按 §7.2；拒绝写 deny 证据与审计；生成 Agent 配置片段但不自动写入。
DoD：集成测试覆盖 5 工具正例与 UNAUTHENTICATED/DENIED/LEASE_EXPIRED/PACK_EXPIRED/RATE_LIMITED 反例。

## CTX-8（S3 集成，质量 + 开发）

标题：端到端串联 + scripts/m1-smoke.ts + 启动文档
依赖：CTX-3、CTX-6、CTX-7
正文：
- onboarding 与 6 屏从 mock 切到真实 tRPC。
- 按 Spec §12.2 实现 smoke 七步脚本（含 Codex 拒绝、撤销后拒绝、replay）。
- 更新 README：bun install、daemon 启动、web 启动、Agent 接入片段。
DoD：smoke 全绿输出贴票；全新环境按 README 可复现。

## CTX-9（S4 验收，质量门禁）

标题：M1 三层验收 + 红线扫描 + 验收报告
依赖：CTX-8
正文：
按 Spec §12 执行：单元/集成/E2E/静态四层；红线 grep（明文、0.0.0.0、写 Agent 配置）。
产出 artifacts/m1-acceptance.md：测试结果、覆盖场景、遗留风险、真机门禁清单（真实扫描、Keychain、MCP 握手、10 分钟计时）。
未附原始输出不得通过。
