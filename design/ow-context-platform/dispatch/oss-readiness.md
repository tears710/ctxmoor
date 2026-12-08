# 开源就绪批次台账 · chore/oss-readiness

| 项 | 内容 |
| --- | --- |
| 分支 | `chore/oss-readiness`（从 main 建，不推远端） |
| 起始 | 2026-12-07 23:48 +0800 |
| 目标窗口 | 至 2026-12-08 08:00 +0800 |
| 范围 | 只做「不需要用户裁决」的开源外壳与工程缺口；产品定位、许可证、身份脱敏等留待裁决 |
| 门禁 | 每次提交前 `bun run verify` 与 `bunx biome ci .` 必须全绿 |

## 并发约束（硬规则）

仓库同时有其他会话在写。开工前先 `git status --porcelain` 记录快照；提交时只暂存本批次自己改过的路径。

- 禁止 `git add -A` / `git add .`
- 禁止全仓 `bun run check`（会重写 vendored 目录与他人在制品）；只对明确路径跑 `biome check --write`
- 禁止改动他人在制品、禁止 push、禁止重写历史、禁止切回 main
- 不新增依赖（`bun.lock` 是共享文件）

## 批次状态

| 批次 | 内容 | 状态 | 证据 |
| --- | --- | --- | --- |
| 1 | CI + 社区健康文件 + Biome 范围收敛 | ✅ 已提交 | `7e9e32e`；verify 506/0；biome ci 0 error / 381 文件 |
| 2 | 重写根 README：去掉 Better-T-Stack 样板，补真实产品说明与 quickstart | ✅ 已提交 | `49eb279`；verify 506/0；biome ci 0 error / 381 文件 |
| 3 | 文档站去 Starlight 脚手架：安装、daemon、MCP 工具、安全模型、概念 | ✅ 已提交 | `17104a1`；verify 506 pass / 0 fail（5111 expect，50 文件）；biome ci 0 error / 384 文件（58 warning、8 info）；`apps/docs` build 8 页 |
| 4 | 本地一键起栈：compose 补 postgres/auth/web（server 保留转 cloud profile；daemon 容器化受阻，见遗留项） | ✅ 已提交 | `92c4a9b`；verify 506 pass / 0 fail（5111 expect，50 文件）；biome ci 0 error / 384 文件（58 warning、8 info）；compose 端到端已验证；docs build 8 页 |
| 5 | 补未测模块测试：citation-feedback、console-snapshot、im-discovery、claim-extractors | ✅ 已提交 | `5532ef4`；verify 566 pass / 0 fail（5296 expect，54 文件）；biome ci 0 error / 388 文件（58 warning、8 info） |
| 6 | backlog 补 status/evidence 字段；修正 design/README.md §6 过期状态 | ✅ 已提交 | `cb37ba3`；verify 566 pass / 0 fail（5296 expect，54 文件）；biome ci 0 error / 388 文件（58 warning、8 info） |
| 7 | 批次全部完成后的兜底项：给 `TwinService` 补单元测试（此前仅 v2.test.ts 一个用例） | ✅ 已提交 | `19abc9e`；verify 589 pass / 0 fail（5368 expect，55 文件）；biome ci 0 error / 389 文件（58 warning、8 info） |
| 8 | 兜底项：给 `content-cipher` 补单元测试（落库加密实现，此前只被当 helper 用） | ✅ 已提交 | `6917a2e`；verify 616 pass / 0 fail（5458 expect，56 文件）；biome ci 0 error / 390 文件（58 warning、8 info） |
| 9 | 兜底项：给 `agent-service` 补单元测试（Agent Key 生成/哈希/Bearer 解析/连接片段，此前零直接断言） | ✅ 已提交 | `cdaed73`；verify 659 pass / 0 fail（5593 expect，57 文件）；biome ci 0 error / 391 文件（58 warning、8 info） |
| 10 | 兜底项：给 `grant-service` 补单元测试（授权门禁：scope 天花板/收窄/工具授权/吊销/矩阵/diff，此前只被当构造 helper 用） | ✅ 已提交 | `bc0e45d`；verify 734 pass / 0 fail（5797 expect，58 文件）；biome ci 0 error / 392 文件（58 warning、8 info） |
| 11 | 兜底项：给 `services/ids.ts` 补单元测试（ULID 生成器，全仓零直接断言；附带三套 id 生成器与 `idSchema` 的一致性核对） | ✅ 已提交 | `51c2e15`；verify 766 pass / 0 fail（6124 expect，59 文件）；biome ci 0 error / 393 文件（58 warning、8 info） |
| 12 | 兜底项：给 `services/action-service.ts` 补单元测试（风险分级、payload 递归脱敏、决策状态机与 DTO 投影） | ✅ 已提交 | `422c3bf`；verify 882 pass / 0 fail（6363 expect，60 文件）；biome ci 0 error / 394 文件（58 warning、8 info） |

## 批次遗留项

### 批次 3（文档站）

- 变更文件：`apps/docs/astro.config.mjs`、`apps/docs/README.md`、`src/content/docs/index.mdx`，新增 `guides/installation.md`、`guides/daemon.md`、`guides/concepts.md`、`reference/mcp-tools.md`、`reference/security.md`，删除占位 `guides/example.md`、`reference/example.md`。无接口/Schema 变化。
- `src/assets/houston.webp` 是 Starlight 启动图，已无引用；按「不删除文件」硬规则保留，待授权清理。
- `guides/billing-analytics.mdx` 正文仍是中文，本批只把侧栏标签改成英文；翻译不在本批范围。
- `astro.config.mjs` 未设 `site`，sitemap 集成跳过（公开域名属待裁决项，不擅自填）。
- 文档站不在 `bun run verify` 内，改页面需另跑 `bun run --cwd apps/docs build`。
- 文档已如实记录两处代码/配置漂移，修正留给后续批次：`.env.schema` 声明 `CTXMOOR_DAEMON_HOST` / `CTXMOOR_DAEMON_DATABASE_PATH`，但 `loadEnv()` 只读 `CTXMOOR_DAEMON_DB_PATH` 且 host 是常量；`CTXMOOR_CONSOLE_TOKEN` 被解析但无路由消费。
- 根 README「Every non-NOT_FOUND domain error maps to PRECONDITION_FAILED」只对 `DomainError` 成立，`ContextError` 另有映射表（`apps/daemon/src/routers/errors.ts`）→ 已在批次 6（`cb37ba3`）修正。

### 批次 4（本地 Compose 栈）

- 变更文件：`docker-compose.yml`、`.dockerignore`、新增 `apps/auth/Dockerfile`、`apps/web/Dockerfile`、`apps/web/vite.config.ts`、`README.md`、`apps/docs/src/content/docs/guides/installation.md`。无接口/Schema 变化；新增服务端变量 `CTXMOOR_DAEMON_PROXY_URL`，只加进 `vite.config.ts` 的 `loadEnv` 前缀表，不进 `apps/web/.env.schema`（不暴露给浏览器）。
- **daemon 未容器化**，与批次原标题有出入，证据如下：`DAEMON_HOST` 是常量 `127.0.0.1`（`apps/daemon/src/daemon-env.ts:6`），bridge 网络下容器只绑自己的 loopback，宿主端口转发不可达；实测本机 Docker Desktop 29.8.0 的 `--network host` 也不通宿主 loopback（容器内监听 `127.0.0.1:18999`，宿主 curl 无响应）。反向可达：bridge 容器经 `host.docker.internal` 能访问宿主 loopback 服务（实测返回 200）。故 compose 只起 postgres/migrate/auth/web，daemon 留宿主，已列入待裁决。
- 容器化 console 必须给 daemon 设 `CTXMOOR_DAEMON_ALLOWED_HOSTS=host.docker.internal`：vite 代理 `changeOrigin` 会改写 Host，否则被 `apps/daemon/src/app.ts` 的 loopback Host 门禁 403。
- web 镜像必须 `bun install --linker=hoisted`：`vite.config.ts` 把 react alias 到根 `node_modules/react`，干净的 isolated 安装不产生该路径，rolldown 报 `UNLOADABLE_DEPENDENCY` 起不来。
- `server` 服务保留但转 `profiles: ["cloud"]`：`apps/server/src/index.ts` 只 `export default app`，不 listen，原 `CMD bun dist/index.mjs` 起不来也过不了 3000 健康检查。默认 `docker compose up` 不再带它。
- **冷缓存构建受阻（既有问题，非本批引入）**：`bun.lock` 锁死 `https://registry.npmmirror.com/@polar-sh/adapter-utils/-/adapter-utils-1.1.1.tgz`，镜像 CDN 返回 404（宿主 curl 跟随重定向后同样 404，公共 npmjs.org 为 200）。`BUN_CONFIG_REGISTRY` 覆盖无效，bun 仍用锁文件里的绝对 URL。本批验证是把宿主缓存中该包按 bun 1.4.5 的命名（`adapter-utils@1.1.1@@@1`，无 registry 段）播进 BuildKit cache mount 后构建成功的；**提交的 Dockerfile 不含任何本地 workaround**，陌生人冷构建仍会失败。
- 端到端验证记录（macOS / Docker Desktop 29.8.0）：postgres healthy；migrate 输出 `Migrations applied successfully`；auth `/api/health` 返回 `ok:true db:ok`；console `/` 返回 200；`/context-api/healthz` 经容器代理拿到宿主 daemon JSON；`/api/auth/providers` 返回 `{"providers":[]}`；三个发布端口均绑 `127.0.0.1`。验证用 daemon 跑在 8797（8787 被既有 tears-workbench 容器占用），`CTXMOOR_DATA_DIR` 为临时目录，未碰真实库。
- `.dockerignore` 新增排除 `.qoder`/`.archify`/`.codex`/`.agents`/`.qwen`/`design`，避免把他人在制品与设计材料打进镜像。
- 未验证项：Linux 宿主上的 compose 行为、`--profile cloud` 的 server 构建、冷缓存（无宿主 bun 缓存）构建。

### 批次 5（未测模块补测）

- 变更文件：新增 `apps/daemon/test/citation-feedback.test.ts`、`console-snapshot.test.ts`、`im-discovery.test.ts`、`claim-extractors.test.ts`，共 60 个用例（9 / 16 / 19 / 16）。无源码、接口、Schema 变化，无新依赖；复用既有 `test/fixtures/ctx5.ts` harness。
- 覆盖要点：citation-feedback 的 redact 落库、三引用键任一即可、单次裁决状态机与过滤/排序/默认 100 条上限；console-snapshot 的 apiKeyHash 不外泄、capabilityMeta 文案、grantDiff 名称回退与 risk 映射、当日 stats 与 passRate 取整、packPreviews 挂载与 grantInput 三级回退、扫描候选在 running/重启驱逐/未接服务时为空；im-discovery 的 PATH 优先级、DWS JSON 版本解析、Qoder 插件缓存数字序回退、docker 容器名/镜像匹配、login 恒为 unknown；claim-extractors 的标题/bullet/表格三种形态、围栏与 front matter 跳过、200 条上限、CRLF 与内联标记清洗。
- **Bun 的 `os.homedir()` 在进程启动时固定**，运行期改 `process.env.HOME` 不生效（实测：改后仍返回真实家目录），而 `process.env.PATH` 是运行期读取的。故 im-discovery 中依赖家目录的分支（Qoder 插件缓存、`~/Applications`）改用子进程在启动时注入 `HOME`/`PATH` 验证，不触碰真实家目录。
- `/Applications` 无法重定向，桌面客户端部分只断言与宿主无关的结构不变量（provider 顺序、feishu 去重、`installed ⇔ path !== null`、login 恒 unknown）。三个 bundle 用例带 `test.skipIf`，宿主已装同名应用时跳过；本机 `/Applications` 有 DingTalk.app、WeChat.app，无 Feishu/Lark/WXWork，故本批三个用例均实际执行。
- 测试固化的既有行为（本批不改代码，仅记录以免后续误判为缺陷）：claim-extractors 中 statement 短于 2 字符或谓词长于 40 字符会退化为 `note`，两列表格第二列为「谓词/关系/predicate」时整行按表头跳过；console-snapshot 的 `credentialScope` 取第一个 allowed tool 的 scopes、与 capability 类型无关，stats 分母只含当日 `ok`/`denied` 审计（`error` 不计入）；citation-feedback 的 path/query/note 空串落 null，`agent_id`/`pack_id` 外键由 SQLite 强制，fixture 必须建真实行。
- 未验证项：无新增未执行验证；上述 `skipIf` 用例在已装 Feishu/Lark/WXWork 的宿主上会跳过。

### 批次 6（backlog 状态字段与过期文档修正）

- 变更文件：`design/ow-context-platform/product-backlog.json`、`design/ow-context-platform/README.md`、`README.md`。无源码、接口、Schema 变化，无新依赖。`design/` 在 `biome.json` 的 `files.includes` 里被 `!design` 排除，故只对根 `README.md` 跑了 `biome check --write`（无 fix）。
- 45 个故事各加 `status` + `evidence`，顶层加 `statusAsOf`（2026-12-07）与 `statusLegend`。分布：39 `implemented`、4 `partial`（S11/S23/S28/S34）、2 `not_started`（S25/S26）。`status` 只描述代码实现，不描述验收；真机/H1 与浏览器实测仍单独记录。
- 核对方式：逐故事读源码与测试，不照抄旧 `scopeNotes`。`evidence` 写到文件与行号（行号以 2026-12-07 工作树为准，会随后续改动漂移）。
- 本批查实并写进 evidence 的代码/文档漂移（**只记录，未改代码**）：
  - `action_requests` 表（`apps/daemon/src/db/schema.ts:243`）没有 `expires_at` 与内容哈希列，`routers/actions.ts` 只有 `list`/`decide`/`execute`。故 S11/S34 原文的「期限」「内容哈希绑定」「过期拒绝」「actions.get/revoke」未实现 → 两者标 `partial`。
  - 动作幂等靠状态机守卫（`action-executor.ts:477-494`：`executed` 返回原回执，`unknown`/`failed`/`cancelled`/`executing` 拒绝再派发），不是故事原文的「稳定幂等键」。
  - `routers/agents.ts` 无 `rotateKey`/`revokeKey`，轮换由 `issueKey` 覆盖 `apiKeyHash` 完成；`agentStatusSchema` 只有 `active`/`paused`（`packages/core/src/schema/agent.ts:12`），无 `revoked` 态。S12A 的 demoBoundary 仍成立，故标 `implemented` 并写明 API 差异。
  - `GATEWAY_TOOL_NAMES`（`apps/daemon/src/mcp/tools.ts:252`）是 14 个工具，不是 S35A 原文的 9 个；`entity.get`/`timeline.query`/`memory.claim` 未按该命名落地，由 `ontology.*` 与 `context.memory` 承担。
  - 全仓无 Recipe 实现（`apps/daemon/src`、`packages/core/src` 无 `recipe` 标识符），来源接入走固定适配器 → S25/S26 `not_started`。
  - 无实体级身份合并/拆分（无 `splitEntity`/`unmerge`/`mergeEntities`）；已有的是 Claim 级 `claims.similar/conflicts/merge`（`claim-service.ts:509`）。`identity.tsx` 实际接 `ontology.*`，不是身份裁决工作流 → S28 `partial`。
  - `governance.tsx` 的队列读 `console.snapshot.actions` 投影而非 `actions.list`，新鲜度受 snapshot 轮询约束。
- 控制台接线核实：`apps/web/src/routes/context/` 页面均走 `features/context/daemon-client.ts` 的手写 fetch 封装（`trpcRequest`，非 `@trpc/client`），默认数据源是 live 的 `console.snapshot`；mock 仅在显式 `?mock=` 开关下可达。故 design/README.md 的「六主屏已接真实 tRPC」与「M2/M3 待实施」均已过期，本批改为不写死页面数量的表述（`cookie-bridge.tsx` 属他会话在制品，未纳入断言）。
- design/README.md §6 修正：步骤 3 改「自动化已验证（m1-smoke.json 12 步全 pass、433 checks / 0 fail），真机 H1 未执行」；步骤 4 改「页面与 C0 已落地，C1 Recipe 未开工」；步骤 5 改「已完成，真机 Keychain 属 H1」；步骤 6 保持「待启动」——`dispatch/` 下确实没有对比度或键盘焦点证据。§1 的「全仓 488 测试通过」改为 566。
- 根 README 修正批次 3 遗留的错误映射断言：`DomainError` 的十个 `*_NOT_FOUND` → `NOT_FOUND`、`SOURCE_NAME_EXISTS` → `CONFLICT`、其余 → `PRECONDITION_FAILED`（`apps/daemon/src/errors.ts:58`）；`ContextError` 另有映射表（`apps/daemon/src/routers/errors.ts:4`）。`apps/docs` 的 `guides/daemon.md` 与 `reference/security.md` 原本已写对，未改，故本批不需要重跑 docs build。
- ~~**未做（属待裁决）**：`product-backlog.json` 的 `codebase` 字段仍是 `.`~~ ——已在批次 13 随裁决 3A/4A 改为 `"."`，`architecture-closure.delivery.json` 的两处绝对路径同时改为仓库相对路径。
- 未验证项：`dispatch/m1-acceptance.json` 是 2026-12-06 快照（`testsPassed: 406`），本批未重写历史证据，只在 S23 的 evidence 里注明数字未随后续批次更新；H1 真机项、键盘焦点与对比度验证仍未执行。
- 批次 3 遗留的 env 漂移（`.env.schema` 声明 `CTXMOOR_DAEMON_HOST`/`CTXMOOR_DAEMON_DATABASE_PATH` 但 `loadEnv()` 只读 `CTXMOOR_DAEMON_DB_PATH`、host 是常量；`CTXMOOR_CONSOLE_TOKEN` 被解析但无路由消费）**本批未修**：改 env schema 会触发 varlock codegen 并影响他会话，超出本批「文档状态」范围，仍开放。

### 批次 7（TwinService 补测）

- 变更文件：新增 `apps/daemon/test/twin-service.test.ts`（23 个用例），台账本身。无源码、接口、Schema 变化，无新依赖；复用既有 `test/fixtures/ctx5.ts` harness，额外的 skill grant / source connection 直接插表，不碰他会话在改的 `source-service.ts`、`knowledge-*.ts`。
- 选它的理由：`apps/daemon/src/services/twin-service.ts` 全仓只有 `v2.test.ts:419-448` 一个用例（4 条断言）覆盖，是剩余 service 里覆盖最薄的一个。同 describe 下的第二个用例只走 `leases.issue`，不经过 TwinService。
- 覆盖要点：create 的 name trim / 空名 / 重名（含仅空白差异）/ grant 必须属于 pack / scope 天花板不得放宽 / 去重 / 允许 draft pack / 缺 pack 透传 NOT_FOUND；list 与 get 的 id/name 双键查找、`toTwinDto` 投影；setStatus 暂停后 resolve 拒绝、恢复后放行、updatedAt 跟随注入时钟；resolve 的 capability 投影（只留 allowed、scopes 收窄、tools 只列 allowed）、空天花板继承 live effective scopes、非 grant 拥有者 DENIED、grant 子集绑定、pack 非 active / revoked / 过期的三种错误码、grant 过期时 `details.reasons` 带 `grant_expired`、packId 为 null 的行、纯 source pack 因无 capability 被拒、token 估算与预算透传。
- **本批查实的既有行为差异（只固化，未改代码）**：`resolve()` 的 `capabilities` 会按 twin scope 天花板二次收窄（`twin-service.ts:196`），但 `grantIds` 只按 `capability.allowed` 过滤（`twin-service.ts:228`），不看天花板。故 twin 只授 `mcp:github:read` 时，`capabilities` 只剩 MCP，`grantIds` 仍含被排除的 skill grant。下游不因此扩权：`leases.issue` 用 `intersectScopes([capabilityScopes, input.scopes])` 重新收窄（`lease-issuer.ts:189-192`），天花板仍成立；但 lease 的 `grantIdsJson` / `toolGrantIdsJson` / `credentialRefsJson` 会带上天花板外的 grant。是否让两处口径一致属行为变更，留给后续批次决定。
- 未验证项：无新增未执行验证；本批未跑 `apps/docs` build（未改文档站页面）。

### 批次 8（content-cipher 补测）

- 变更文件：新增 `apps/daemon/test/content-cipher.test.ts`（27 个用例），台账本身。无源码、接口、Schema 变化，无新依赖；只用 `node:crypto`/`node:fs` 与临时目录，不建库、不碰他会话在改的 `source-service.ts`、`knowledge-*.ts`、`local-discovery.ts`。
- 选它的理由：`apps/daemon/src/services/content-cipher.ts` 是正文落库加密的唯一实现（AES-256-GCM），但全仓只有 `source-snapshots.test.ts:277`、`:287` 把 `createContentCipher` 当构造 helper 用，没有任何用例直接断言它自身的信封格式、认证失败与密钥文件行为。
- 覆盖要点：信封 `v1.<base64(iv‖tag‖body)>` 的字节布局、空正文只占 28 字节、多字节 UTF-8、2 万段超长正文、每次调用换新 IV（20 次全不同且都可解）、`keyLocator`/`keyVersion` 透传、非 32 字节 key 拒绝；异 key 与翻 body / 翻 tag / 翻 IV 四种篡改均拒绝、27 字节报 `ciphertext payload is truncated`、恰好 28 字节走认证失败而不是截断、六种非 `v1` 前缀报 `unsupported ciphertext payload`；env key 的 base64 / hex / 大写 hex 三种写法互通、首尾空白被 trim、locator 为 `env:CTXMOOR_CONTENT_KEY`、四种错误长度拒绝；file key 的 0700 目录 + 0600 文件、递归补父目录、跨调用复用且不重写密钥、采纳外部预置密钥、已存在但长度错时抛错且不覆盖原文件。
- **进程单例在子进程里验证**：`bun test` 把所有文件跑在同一进程，`content-cipher.ts:104` 的 `ephemeral` 是模块级共享状态，故 `getDefaultCipher`/`setDefaultCipher` 的全部断言都用 `Bun.spawnSync` 子进程执行（沿用批次 5 的做法），本批不改动共享测试进程的默认 cipher。子进程覆盖：env 分支命中、同进程缓存同一实例、首次调用后改 `process.env` 不生效、无 env 时 locator 为 `ephemeral:process`、`setDefaultCipher` 覆盖生效、两个进程的 ephemeral key 互不通用、env key 非法时抛错而不是静默退回随机 key。
- **本批查实的既有行为（只固化，未改代码）**：`createFileKeyCipher` 每次调用都 `chmodSync(keyDir, 0o700)`，但只在**新建**密钥文件时 chmod 0600（`content-cipher.ts:88-89` 在 catch 分支内）；已存在的密钥文件权限不会被收紧，用例断言预置的 0644 文件调用后仍是 0644。是否补一次无条件 chmod 属行为变更，留给后续批次决定。
- 未验证项：权限断言依赖 POSIX mode，CI 只跑 `ubuntu-latest`（`.github/workflows/ci.yml:14`），未在 Windows 验证；本批未改文档站页面，未跑 `apps/docs` build。

### 批次 9（agent-service 补测）

- 变更文件：新增 `apps/daemon/test/agent-service.test.ts`（43 个用例），台账本身。无源码、接口、Schema 变化，无新依赖；复用既有 `test/fixtures/ctx5.ts` harness，不碰他会话在改的 `source-service.ts`、`knowledge-*.ts`、`local-discovery.ts`、`routers/*`。
- 选它的理由：台账 1–8 全部已提交，按兜底规则挑覆盖最薄的 service。`apps/daemon/src/services/agent-service.ts`（250 行）承担 Agent Key 的生成、SHA-256 落库、Bearer 解析与连接片段生成，属安全关键路径，但全仓只有 `test/mcp-gateway.test.ts:24` 把 `issueAgentKey`/`setAgentStatus` 当构造 helper 用，`generateAgentKey`、`hashAgentKey`、`registerAgent`、`listAgents`、`getAgentDto`、`touchAgent`、`findAgentByAuthorization`、`buildConnectSnippet` 八个导出函数零直接断言。
- 覆盖要点：key 形态 `ctx_agent_<64 hex>` 与 100 次不重复、`sha256:<hex>` 与独立 `node:crypto` 摘要一致且不含明文；registerAgent 的建行默认值（active / 无 key / lastSeenAt null / 注入时钟）、(kind,name) 幂等只刷元数据、`??` 语义下省略与显式 null 都保留原值、同 name 不同 kind 分行、name 大小写与空白敏感、重注册不清 key hash / status / lastSeenAt；listAgents 与 getAgentDto 不暴露 `apiKeyHash`（getAgent 返回原始行含 hash）、未知 id 两个 getter 都报 `AGENT_NOT_FOUND`；issueAgentKey 明文只出现一次、整行 JSON 不含明文、updatedAt 跟随注入时钟、轮换后旧 key 不再解析、两个 agent 的 key 不可互换、未知 id 不写行、发 key 不会顺带恢复 paused；setAgentStatus 暂停/恢复与时钟、暂停后 key 仍解析（paused 门禁在 `mcp/auth.ts:44`）、未知 id 报错且不改动；touchAgent 写 lastSeenAt/updatedAt、不动 status/hash/createdAt、未知 id 静默无操作；findAgentByAuthorization 的 scheme 大小写与多空白/Tab 容忍、未签发 key 与全无 key 时为 null、12 种畸形 header 返回 null、截断 key 与裸前缀不匹配；buildConnectSnippet 的 qoder/claude_code JSON 块与 codex TOML 块（含独立 headers 表与结尾换行）、maskedKey 恒为 `ctx_agent_***`、按 kind 回落配置路径（`~/.qoder/settings.json` / `.mcp.json` / `~/.codex/config.toml`）、显式路径优先、默认 endpoint 为 `http://127.0.0.1:<port>/mcp`。
- **「畸形 header 不碰数据库」用 Proxy 断言**：`findAgentByAuthorization` 的注释承诺格式检查在查库之前，用例传入一个任何属性访问都抛错的 `Proxy({} as DaemonDatabase)`，12 种畸形输入全部返回 null 而不触发 trap，从而固化短路顺序（`agent-service.ts:192-196`）。
- **默认 endpoint 在子进程里验证**：`buildConnectSnippet` 的默认参数在调用时读 `loadEnv().port`，而 `apps/daemon/.env` 写着 `CTXMOOR_DAEMON_PORT=8788`。沿用批次 5/8 的 `Bun.spawnSync` 做法，子进程 cwd 设为新建临时目录（避开 bun 的 `.env` 自动加载），分别验证显式 `8791` 与删除该变量时回落 `DEFAULT_DAEMON_PORT`（8787），不修改共享测试进程的 `process.env`。
- **本批查实的既有行为（只固化，未改代码）**：
  - `agent_clients` 只有 `agent_clients_kind_idx` 普通索引（`apps/daemon/src/db/schema.ts:68`），(kind,name) 没有唯一约束；`registerAgent` 的幂等是应用层 SELECT-then-INSERT，并发下可产生重复行。是否加唯一索引属 Schema 变更，留给后续批次。
  - `registerAgent` 与 `buildConnectSnippet` 都用 `??` 回落，故空字符串会覆盖原值（`version: ""` 落库、`configPath: ""` 不被 per-kind 默认替换）。`routers/agents.ts` 的 zod `min(1)` 挡住了 API 入口，但服务层直调可达。
  - `touchAgent` 对未知 id 不报错（UPDATE 影响 0 行），与 `getAgent`/`setAgentStatus`/`issueAgentKey` 的 `AGENT_NOT_FOUND` 口径不一致。
- 未验证项：无新增未执行验证；本批未改文档站页面，未跑 `apps/docs` build。

### 批次 10（grant-service 补测）

- 变更文件：新增 `apps/daemon/test/grant-service.test.ts`（75 个用例），台账本身。无源码、接口、Schema 变化，无新依赖；复用既有 `test/fixtures/ctx5.ts` harness，能力注册走 `capability-registry` 的 `registerMcp`/`registerSkill`，credential/source 行直接插表，不碰他会话在改的 `source-service.ts`、`knowledge-*.ts`、`local-discovery.ts`、`routers/*`。
- 选它的理由：台账 1–9 全部已提交，按兜底规则挑覆盖最薄的 service。`apps/daemon/src/services/grant-service.ts`（418 行）是授权门禁本身——scope 天花板、只收窄不放宽、工具级授权、吊销与授权矩阵都在这里，但全仓只有 `mcp-gateway.test.ts`、`memory-packs.test.ts`、`ctx5-pack.test.ts`、`source-snapshots.test.ts` 把 `upsertGrant`/`revokeGrant` 当构造 helper 用；`getGrant`、`grantMatrix`、`diffGrant` 三个导出函数零直接断言，`upsertGrant` 的五个拒绝分支也从未被断言。
- 覆盖要点：注册门禁（未知 agent / 未注册能力 / deprecated skill / untested 与 failed 评估 / unhealthy MCP / health unknown 可授 / 缺失、paused、error 的 source / 缺失与 revoked 的 credential）；scope 规则（三种非 deny 模式空 scope 拒绝、deny 恒存空 scope、去重保序、MCP 工具声明与 skill manifest 两种天花板、父 scope 覆盖子 scope、无声明与空数组声明都视为无上限、对既有 grant 只收窄、deny→allow 可放宽、allow→deny 可收窄、空 scope 的既有 grant 不阻断、revoked/expired 另建新行、pending 原地复活）；工具授权（非 mcp 拒绝、serverId 不符与未声明工具拒绝、工具 scope 宽于 grant 拒绝、窄于放行、deny 工具跳过收窄、整组替换、deny grant 丢弃全部工具但仍校验、expiresAt 默认 null 与透传、投影字段齐全）；落库（新行 active/version 1/id 前缀、更新保 id 与 createdAt 只 bump version、跨 agent 互不影响）；`getGrant`（未知 id 报错、不暴露原始 JSON 列、坏 JSON 降级空数组、工具授权按 grantId 隔离）；`revokeGrant`（未知 id 报错、只翻 status 与 version、可重复吊销、保留工具行）；`grantMatrix`（agent×capability 全叉乘、两种过滤、四态映射、deny/缺失/revoked 归 none、到期当刻即 none、含 credential 不含 source、revoked credential 显示 deprecated）；`diffGrant`（无 grant 时全 added、天花板超限标记、已有 grant 时不再算天花板、added/removed/widened/unchanged 四分类、被覆盖的子 scope 算 added 不算 widened、父 scope 提案算 widened、去重、相同提案空 diff、未知能力与未知 agent 都不抛）。
- **没有可注入时钟**：`upsertGrant`（`grant-service.ts:240`）与 `revokeGrant`（`:315`）直接调 `Date.now()`，不同于 `twin-service` 的注入式 `now`。故时间戳断言用调用前后的 `Date.now()` 夹逼，不用 harness 的 `START` 时钟；`grantMatrix` 的 `now` 是显式参数，到期用例传 `START+999` / `START+1000` 精确验证 `<=` 边界。
- **本批查实的既有行为（只固化，未改代码）**：
  - `agent_grants` 只有 `agent_grants_agent_id_idx` 普通索引（`apps/daemon/src/db/schema.ts:155`），(agentId, capabilityType, capabilityId) 没有唯一约束。重复开放行下两处口径相反：`findOpenGrant` 取**第一条**（`grant-service.ts:138`），`grantMatrix` 的 `openByKey` 后写覆盖取**最后一条**（`:349`）。即矩阵显示的那条 grant 与 upsert 实际改的那条可能不是同一条。用例直接插第二条开放行固化了这个分叉。是否加唯一索引属 Schema 变更，留给后续批次。
  - `upsertGrant` 更新时无条件用 `input.expiresAt ?? null` 覆盖 `expiresAt`（`:188`、`:249`），**省略该字段会清掉既有到期时间**，不是保留原值。与 `agent-service.registerAgent` 的 `??` 保留语义相反。
  - `listCapabilities`（`capability-registry.ts:172`）只返回 skill + MCP + credential，**不含 source connection**。故 source 类型的 grant 可以落库并受天花板约束，却永远不出现在 `grantMatrix` 的 cells 里。
  - `diffGrant` 不调 `ensureAgent`，且 `safeCeiling` 吞掉 `assertGrantable` 的异常（`:408-418`），故未知 agent / 未知能力都返回 `grantId: null`、`exceedsCeiling: false` 而不报错；`exceedsCeiling` 只在**不存在开放 grant** 时才计算。
  - 服务层不校验 scope 语法，大写 `MCP:GitHub:READ` 在无天花板能力上可原样落库；唯一守卫是 `routers/grants.ts` 的 zod `scopesSchema`。
  - 空数组天花板与 `null` 天花板等价，都跳过收窄检查（`:194` 的 `length > 0`）。
  - deny 模式的 grant 仍会校验 toolGrants（可抛 `TOOL_NOT_FOUND` / `TOOL_GRANT_WIDENED`），但一行都不写（`:276`）。
  - `routers/grants.ts` 只暴露 `matrix`/`upsert`/`revoke`/`diff`，没有 `get` procedure；`getGrant` 仅服务内部使用。
- 未验证项：无新增未执行验证；本批未改文档站页面，未跑 `apps/docs` build。并发重复开放行的产生路径（应用层 SELECT-then-INSERT 竞态）未做并发实测，只用直接插表构造。

### 批次 11（ids 补测）

- 变更文件：新增 `apps/daemon/test/ids.test.ts`（32 个用例），台账本身。无源码、接口、Schema 变化，无新依赖；不建库、不碰他会话在改的 `source-service.ts`、`knowledge-*.ts`、`local-discovery.ts`、`routers/*`、`scanner/service.ts`。
- 选它的理由：台账 1–10 全部已提交，按兜底规则挑覆盖最薄的 service。`apps/daemon/src/services/ids.ts`（47 行）是 `ulid`/`newId` 的唯一实现，被 audit、lease-issuer、pack-compiler、persona-version、action-service、export-service、pack-evaluation、citation-feedback、`mcp/{gateway,tools,personal-tools}`、`auth/owner`、`routers/{exports,feedback,actions,ontology}` 引用，但 `test/` 下对 `newId(` / `ulid(` 零命中——每个用例都只把它当建行工具，从未断言它自身的契约。
- 覆盖要点：26 字符 Crockford（10 时间 + 16 随机）、200 次抽样不含 I/L/O/U、时间前缀对 0/1/31/32/START/2^48-1 精确往返、300 个不同毫秒各换新随机、`newId` 前缀拼接与省略 now 时读 wall clock、前缀原样透传不校验（空串与大写前缀都落库成形但被 `idSchema` 拒）；输入守卫（负数与 -Infinity 夹到 0、小数向下取整、时间前缀不做 48 位掩码故 2^48 编码为 `8000000000`、超 32^10 按模回绕）；计数器（同毫秒随机分量严格 +1、1000 次同毫秒唯一且字典序递增、跨毫秒重新随机而非续加、时钟回拨破坏字典序、两进程互不共享、`newId` 与 `ulid` 共用同一计数器）；一致性（`newId` 的 10 个前缀、`createId` 的 20 个前缀、`ID_PREFIXES` 的 19 个值、`scan_` + `newUlid` 全部过 `idSchema`，最长前缀 `toolgrant` 仍在 64 字符内）。
- **进程级状态在子进程里验证**：`lastTime` / `lastRandom` 是模块级共享（`services/ids.ts:11-12`），而 `bun test` 把所有文件跑在同一进程。沿用批次 5/8/9 的 `Bun.spawnSync` 做法，全部计数器序列断言在子进程执行，不改动共享测试进程已抽过的 id 状态；只读时间前缀与形状的断言留在进程内。
- **本批查实的既有漂移（只记录，未改代码）**：
  - **三套 id 生成器并存**：`src/ids.ts` 的 `createId`（base36 时间 + 16 hex，小写，直接读 `Date.now()`，无可注入时钟）、`src/services/ids.ts` 的 `ulid`/`newId`（Crockford ULID，同毫秒单调，可注入 now）、`src/scanner/ids.ts` 的 `newUlid`（Crockford ULID，无单调计数器、无输入守卫）。三者产物都满足 `idSchema`，但只有第二套兑现了「ULID 保持顺序稳定」的注释承诺。是否收敛成一套属行为变更，留给后续批次。
  - **`ID_PREFIXES`（`packages/core/src/schema/common.ts:35`，19 项）全仓无人 import**，是死导出；真实前缀在各调用点硬编码。表里缺 `newId` 用的 `pver`、`trace`，以及 `createId` 用的 `doc`/`ent`/`im`/`ptok`/`rel`/`snap`/`src`/`term`/`twin`（共 10 个）；表里的 `scan` 由 scanner 自己的 `newUlid` 拼接。反向不缺项：19 个登记值都有真实调用点。`idSchema` 只校验形状不校验前缀归属，故该漂移不会报错。
  - **`ulid` 的守卫只覆盖有限数**：`Math.max(0, Math.floor(now))` 对 `NaN` / `+Infinity` 仍得 `NaN`，`ALPHABET[NaN]` 为 `undefined`，实测产出 106 字符的 `undefined…` 串。当前调用点只传 `Date.now()` 或注入时钟的有限数，故不可达。
  - **`newUlid` 没有同样的守卫**：实测 `newUlid(1.5)` 产出 `000000000undefined…`、`newUlid(-1)` 产出 10 段 `undefined` 拼接，均超 `idSchema` 的 64 字符上限。scanner 只无参调用（`scanner/service.ts:197`），故同样不可达。
  - `idSchema` 的 ULID 段字符类 `[0-9A-HJKMNP-TV-Za-z]+` 允许小写，故并不强制 Crockford；`createId` 的 base36 小写后缀正是靠这一点通过校验。
- 未验证项：无新增未执行验证；本批未改文档站页面，未跑 `apps/docs` build。对 NaN / Infinity / 非整数输入只断言「不是合法的 26 字符 ULID」，不把垃圾输出固化为期望值。三套生成器的并发唯一性未做并发实测，只用同进程连续抽样与跨进程对照。

### 批次 12（action-service 补测）

- 变更文件：新增 `apps/daemon/test/action-service.test.ts`（116 个用例，9 个 describe），台账本身。无源码、接口、Schema 变化，无新依赖；不建库、不碰并发会话在改的 `source-service.ts`、`knowledge-*.ts`、`local-discovery.ts`、`routers/*`。
- **交付链路异常（如实记录）**：该文件由 04:25 的自动化跑在提交批次 11 之后写成，随后 04:54–07:48 的 7 次 cron 全部在 ~11s 内失败（`execution-failure/unknown`），任务在 08:00 到期。根因是任务绑定的 `qwencloud-cn` 自定义模型命中 provider 侧 `429 Your token-plan quota has been exhausted`（同机 07:15 的日报任务同因失败），不是代码问题。本批由人工接手：先独立跑该文件（116 pass），再跑全仓门禁与 biome，然后按显式路径提交。
- 选它的理由：台账 1–11 已提交，主流程里唯一还有执行权却零直接断言的 service 就是 `action-service.ts`——它横在 `file.write` / `webhook.post` 前面做风险分级与审批。此前只有 `action-executor` 相关测试经它间接行事，`classifyRequest`、脱敏深度、非法状态迁移都没有直接用例。
- 覆盖要点：`resolveActionFacts` 仅对有副作用的类型判风险、只升不降；`classifyRequest` 的 g1/g2/g3 边界与未知类型兜底；`createActionRequest` 的对象键与值都在第 6 层内脱敏、第 7 层起整支置 `null` 而非泄漏、脱敏不影响风险判定；持久化（id 前缀、状态初值、时间戳、agent 隔离）；`listActionRequests` 默认上限 100、负 limit 丢最旧而非报错、先过滤后截断；`decideActionRequest` 状态机（重复决策 `INVALID_STATE`、未知 id `NOT_FOUND`、服务层允许空 `decidedBy`）；`getActionRequest` 对他人请求与不存在一视同仁、各状态可读、只读、返回已脱敏 payload；`toActionDto` 恰好 13 个字段、不暴露 `updatedAt` 与原始 JSON、畸形 payload/receipt 退化为 `{}`。
- **本批固化为契约的行为（改动前需先立决策）**：脱敏深度按「从 payload 根算层」= 6，深层置 `null` 不抛错；`listActionRequests` 的负 limit 语义是丢最旧行；`getActionRequest` 不区分「无权查看」与「不存在」是刻意的不可区分性，不要把 `NOT_FOUND` 改成 `FORBIDDEN`。
- 未验证项：无新增未执行验证；本批未改文档站页面，未跑 `apps/docs` build。决策并发（两个调用同时 `decideActionRequest`）未做并发实测，只用顺序二次决策构造 `INVALID_STATE`。

### 批次 13（开源就绪：八项裁决落地）

- 变更文件：`LICENSE`、`NOTICE`、12 个 `package.json` + `apps/web/src-tauri/Cargo.toml` 的 license 字段、根 `README.md`、`apps/docs/.../guides/installation.md`、首页文案（`locales/{zh-CN,en}.ts` 的 landing hunk 与 `routes/index.tsx`）、`apps/web/vercel.mjs`（新增，删除 `apps/web/vercel.json`）、`apps/web/scripts/tauri-build.ts`、`scripts/release-manifest.ts`、`apps/web/.env.schema`、`apps/web/src/lib/{auth-mode,analytics,analytics-consent,analytics-consent.test}.ts`、`components/analytics-consent-banner.tsx`、`routes/{login,__root}.tsx`、`routes/context/route.tsx`、`i18n/index.tsx` 注释、`bun.lock`、`design/` 两处绝对路径。无新依赖。
- 用户八项裁决全部取 A，逐项落地：
  1. **A · Apache-2.0**：LICENSE 全文（201 行）+ NOTICE + 所有 workspace 包与 Tauri crate 加 `license` 字段；README 状态块改为指向 LICENSE，不再写「未选许可证」。
  2. **A · 控制面定位**：README 与 docs 本已一致，只改仍停留在 starter 文案的首页——hero/状态卡/features 重写为注册、最小 pack、可回放证据、逐层授权，CTA 改指控制台与 onboarding；roadmap 记下固定口径。locale 文件的 landing hunk 用 `git apply --cached` 单独暂存，并发会话的其余约 80 行改动保持未暂存、未提交。
  3. **A · 移除硬编码个人域名**：`vercel.json` 的 rewrites 不能读 env，改为构建期 `vercel.mjs`，端点取 `CTXMOOR_AUTH_ORIGIN`/`CTXMOOR_API_ORIGIN`（回落 `VITE_AUTH_URL`/`VITE_SERVER_URL`），都缺则构建失败；Tauri 更新端点改由 `CTXMOOR_UPDATER_ENDPOINT` 经 `scripts/tauri-build.ts` 注入 `--config`，未设置时仅告警；release manifest 接受 `--base-url` 或 `CTXMOOR_RELEASE_BASE_URL`；登录页 host 提示从硬编码 `auth.example.com` 改为读 `VITE_AUTH_URL`。
  4. **A · 历史与公司邮箱**：在隔离克隆 `ctx-moor-public`（`git clone --no-hardlinks --single-branch`）内用 `git filter-branch` 统一作者/提交者为 `Tears710 <tears710@users.noreply.github.com>`，并替换树内绝对路径；主仓未重写、未推送。
  5. **A · 云 auth 可选**：`VITE_CTXMOOR_AUTH_MODE=local` 时 `routes/context/route.tsx` 返回 null session、`/login` 直接重定向进控制台，访问由 daemon owner 绑定把关；安装指南新增「Console without cloud login」，说明 todos/feedback 等云页面在无 server 时不可用。
  6. **A · 遥测显式同意**：`analytics-consent.ts`（localStorage，storage 抛错或不可用时降级为「未决定」）+ 双语横幅；`initAnalytics` 仅在 granted 后初始化，denied 持久化后不再打扰；6 个单测覆盖默认、往返、未知值、重置、抛错与 null storage。
  7. **A · 重锁 `bun.lock`**：1067 条 tarball URL 由 `registry.npmmirror.com` 改为 `registry.npmjs.org`，`bun install --frozen-lockfile` 校验「no changes」。
  8. **A · daemon 不容器化**：沿用既有记录——loopback 不变量与宿主 Keychain/文件系统，容器化需放开 `DAEMON_HOST` 或加 shim，均破坏 spec §4/§11；README 与 spec 已写明，本批无代码改动。
- 部署前提（未验证，需在部署侧补）：线上 Vercel 项目须先设 `CTXMOOR_AUTH_ORIGIN`/`CTXMOOR_API_ORIGIN`（或保留原 `VITE_*`），否则下次构建按设计失败；桌面发布须设 `CTXMOOR_UPDATER_ENDPOINT`，否则包内无更新端点且构建只告警。
- 已知瑕疵：local 模式下 `ConsoleUserMenu` 仍显示「未登录」（`apps/web/src/features/context/user-menu.tsx` 属并发会话在制品，本批未动）；个人 token 的写/治理 scope 仍未服务（既有已知限制，未变）。
- 未验证项：未在真实 Vercel/Tauri 环境触发构建；隔离克隆的重写结果与任何发布动作仍需用户执行；`bun run verify` 888 pass / 0 fail，`bunx biome ci .` 0 error（58 warning / 8 info 为既有基线）。

## 裁决记录（八项均取 A，已落地）

| 项 | 原顾虑 | 裁决与落地 |
| --- | --- | --- |
| LICENSE 选择 | 法律后果；首页已写「开源」 | A：Apache-2.0，LICENSE + NOTICE + 各包 license 字段 |
| 首页定位文案 | roadmap 与 product-judgement 指向不同主线 | A：统一为控制面定位，首页文案重写 |
| 移除硬编码个人域名 | 会断线上与桌面更新的顾虑 | A：env/构建期注入；部署侧补 env 后照常工作，未设则构建失败而非静默断链 |
| git 历史与公司邮箱 | 职务作品权属 | A：隔离克隆重写，主仓不动 |
| 云 auth 是否可选 | 产品边界 | A：`VITE_CTXMOOR_AUTH_MODE=local`，无云登录也能进控制台 |
| 遥测默认显式同意 | 改变采集口径 | A：默认不发，允许后才初始化 |
| 重锁 `bun.lock` | 共享文件 + 国内下载源 | A：公共 registry，frozen 校验通过 |
| daemon 容器化 | 破坏 loopback 不变量 | A：不容器化，文档已写明理由 |

## 每批交付要求

变更文件清单、接口/Schema 变化、`verify` 与 `biome ci` 原始输出、遗留风险。未执行的验证项保持「未验证」，不得填通过。