# ctxmoor

**简体中文** · [English](./README.md)

面向 AI 助手的本地优先上下文与能力控制面。

你已经在跑助手了——Claude Code、Codex、Qoder、Cursor。它们各自管着自己的技能、MCP 服务、凭据和记忆，却没有一个能告诉你：它到底被允许读什么。ctxmoor 装在你自己的机器上，回答这个问题：按固定版本登记能力，按助手和工具分别授权，为一次任务组装最小的任务包，并把每次加载、调用、拒绝和回写都记成可回放的证据。

它不代跑助手，不训练模型，也不替换编辑器。它管的是它们下面的授权与证据层。

> **状态：预发布。** 本机 daemon 与控制台已实现，并有自动化门禁（`bun run verify`）覆盖。目前没有发布产物，部分能力仅支持 macOS。依赖它之前，请先读[已知限制](#已知限制)。
>
> **项目仍在积极开发中。** 接口、数据结构和命令行都可能随时变化。如果你有同样的需求，欢迎一起共创：先开 issue 聊聊方向，再动手改大块代码。
>
> 以 [Apache-2.0](./LICENSE) 授权。

## 演示

一段 80 秒的控制台走查：扫描本机、接入资料、生成任务包、查看待审批的 G3 动作，再回放审计记录。

[![观看演示](./assets/screenshots/overview.png)](./assets/demo/demo.mp4)

视频文件在 [`assets/demo/demo.mp4`](./assets/demo/demo.mp4)（1280×720，1.2 MB，无音轨）。截图和视频来自一个用完即弃的演示数据库，数据由只读扫描生成，不包含任何正文内容。

## 它做什么

完整的产品闭环：

1. **选择** —— 你指定资料来源和明确范围。默认什么都不选。
2. **留存** —— 原文落盘前先加密，作为带哈希、来源版本和留存策略的不可变快照保存。
3. **理解** —— 实体、事件和主张会被归一化。事实、推断和待复核主张分开存放；助手自己说的话永远不会直接变成事实。
4. **组装** —— 针对一个 `taskId` 编译任务包，带 token 预算、证据引用和预览指纹。
5. **消费** —— 助手在限时临时授权（lease）内调用 MCP 网关。每次调用都会重新检查上下文范围、能力授权、工具授权、凭据范围和动作策略的交集；任何一层为空，调用就拒绝。
6. **反馈** —— 采用、冲突和纠正单独记录，与助手自己的说法分开。
7. **撤销 / 删除** —— 撤销在下一次调用时生效。删除会清掉原文和派生内容，只保留不含内容的审计说明。

## 截图

下面每张都是演示数据里的真实界面。

**开始使用**

| 总览                                                                               | 开始使用                                                                               |
| ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| ![今日：助手、生效任务包、待审批动作和临时授权](./assets/screenshots/overview.png) | ![四步激活：扫描、确认范围、生成任务包、接入助手](./assets/screenshots/onboarding.png) |

**资料接入**

| 资料来源                                                                            | 知识库                                                                                          |
| ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| ![自动发现资料来源，只读扫描，加密同步](./assets/screenshots/knowledge-sources.png) | ![六类知识库：Obsidian、钉钉、飞书、QMind、百炼、ima](./assets/screenshots/knowledge-bases.png) |
| ![按需展开的家目录树，逐个目录勾选](./assets/screenshots/local-files.png)           | ![聊天软件接入：复用本机钉钉、飞书、微信登录态](./assets/screenshots/im.png)                    |

**资产与助手**

| 技能与工具                                                                 | 能力注册表                                                                                   |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| ![本机每个助手实际装了什么，只读检查](./assets/screenshots/skills-mcp.png) | ![授权矩阵：按助手和工具区分允许、只读、草稿或不允许](./assets/screenshots/capabilities.png) |
| ![每个助手的密钥、临时授权和最近调用](./assets/screenshots/agents.png)     | ![带证据引用的实体图谱，关系确定、不做推理](./assets/screenshots/ontology.png)               |
| ![跨来源的同一实体归并候选，仅供复核](./assets/screenshots/identity.png)   | ![任务包质量：覆盖、冲突、失效和成本](./assets/screenshots/quality.png)                      |

**授权与治理**

| 任务包                                                                              | 数字分身                                                                            |
| ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| ![按任务签发最小上下文，带 token 预算和预览](./assets/screenshots/packs.png)        | ![分身使用同一任务包，但范围更窄，并带独立人格设定](./assets/screenshots/twins.png) |
| ![审批中心：G1 自动放行、G2 标记、G3 人工审批](./assets/screenshots/governance.png) | ![通过自建隧道和限定作用域的个人令牌远程访问](./assets/screenshots/remote.png)      |

**证据**

| 操作记录                                                        | 脱敏导出                                                                  |
| --------------------------------------------------------------- | ------------------------------------------------------------------------- |
| ![每次放行和拒绝都带完整授权链](./assets/screenshots/audit.png) | ![导出包只含路径、哈希和版本，不含正文](./assets/screenshots/exports.png) |

## 架构

```mermaid
flowchart LR
	subgraph machine["你的机器 —— 仅回环地址"]
		direction TB
		console["控制台<br/>React + TanStack Router<br/>浏览器或 Tauri"]
		daemon["ctxmoor daemon<br/>Bun + Hono · 127.0.0.1:8787"]
		trpc["tRPC 控制面<br/>/trpc 与同源代理"]
		gateway["MCP 网关<br/>/mcp · Streamable HTTP"]
		broker["凭据代理<br/>只存 Keychain 定位符，不落明文"]
		adapters["资料与知识库适配器<br/>本地目录 · Obsidian · ima<br/>钉钉 · 飞书 · QMind · 百炼<br/>助手会话日志"]
		db[("SQLite<br/>所有者绑定 · 加密正文<br/>版本 · 临时授权 · 审计")]
		daemon --- trpc
		daemon --- gateway
		daemon --- broker
		daemon --- adapters
		daemon --- db
	end

	subgraph cloud["可选云服务"]
		auth["Better Auth<br/>人工登录会话"]
		api["云端 API<br/>AI 代理 · 版本端点"]
	end

	agents["AI 助手<br/>Claude Code · Codex · Qoder"] -->|"助手密钥 Bearer"| gateway
	console -->|"tRPC"| trpc
	console -.->|"登录"| auth
	daemon -.->|"校验会话"| auth
	console -.->|"重写"| api
```

daemon 是唯一会碰你的文件、Keychain 和本地数据库的组件。它只绑定回环地址，拥有独立的 SQLite 数据库；云端是可选的，不保存任何上下文数据。助手凭助手密钥走 MCP 网关，不经过控制台的 tRPC 接口。

## 仓库结构

```
apps/
  daemon/    本机 daemon：回环 HTTP、tRPC 控制面、MCP 网关、SQLite
  web/       React 控制台（TanStack Router）与 Tauri 桌面壳
  auth/      Better Auth 服务（人工登录、会话）
  server/    云端 API：AI 代理与版本端点（Vercel 入口）
  docs/      文档站（Astro Starlight）
packages/
  core/      共享契约：权限、风险、任务包、临时授权、审计、脱敏
  db/        云端 Postgres 结构与迁移（Drizzle）
  api/       云端 tRPC 路由
  auth/      云端各入口共用的 Auth 配置
  ui/        共享 shadcn/ui 组件与设计 token
  config/    共享 TypeScript 与工具链配置
design/      产品规格、架构与验收台账
```

daemon 使用**独立的 SQLite 数据库**，绝不复用云端 Postgres 数据面。两边目前没有同步。

## 环境要求

- [Bun](https://bun.sh) 1.3.14（在 `packageManager` 中锁定）
- 凭据代理和浏览器 Cookie 桥接需要 macOS，两者都依赖 macOS Keychain。其余部分可在 Linux 运行。
- 如果想登录控制台，需要 Postgres 和 Better Auth 实例；daemon 本身启动不依赖它们。设置 `VITE_CTXMOOR_AUTH_MODE=local` 可以免云登录运行控制台，此时仅由 daemon 的所有者绑定进行门禁。
- 只有构建 Tauri 桌面版才需要 Rust 1.92+ 和 Xcode 命令行工具。

## 快速开始

```bash
bun install            # postinstall 通过 varlock 生成 env 访问器
bun run env:generate   # 修改任何 .env.schema 后重新运行
```

每个应用在 `.env.schema` 里维护自己的环境变量结构，varlock 据此生成 `src/env.ts`。schema 要提交，`.env` 文件永远不要提交。`bunfig.toml` 已关闭 Bun 的自动环境变量加载，所以独立工具要在所属应用目录下运行。

### 只跑 daemon

```bash
CTXMOOR_DATA_DIR=$(mktemp -d) bun run dev:daemon
```

默认绑定 `127.0.0.1:8787`，数据库位于 `$CTXMOOR_DATA_DIR/ctxmoor.db`（回退到 `~/.ctxmoor/ctxmoor.db`）。

- `GET /healthz` —— 最小健康信息
- `ALL /mcp` —— MCP 网关（Streamable HTTP）
- `/trpc/*` —— 控制面；未绑定 Better Auth 所有者时关闭
- `/api/auth/*` —— 同源 Auth 代理

> **实验时请使用一次性数据目录。** 所有者绑定不可更改。把测试账号绑到真实数据库上，会让这个数据库永久锁定在该测试账号下。

### 完整本地栈

控制台要求已登录的所有者，所以还需要让 `apps/auth` 连上 Postgres 运行。可以全部跑在宿主机上：

```bash
bunx turbo run dev --filter=auth-server --filter=daemon --filter=web
```

`apps/auth` 需要 `DATABASE_URL`、`BETTER_AUTH_SECRET`（至少 32 字符）和 `CORS_ORIGIN`。`apps/web` 需要 `VITE_SERVER_URL`。daemon 需要把 `CTXMOOR_DAEMON_AUTH_URL` 指向你的 Auth 实例。

……或者用 Compose 起 Postgres、云端结构、Auth 和控制台，只在宿主机跑 daemon：

```bash
docker compose up -d --build   # postgres、migrate、auth、web，全部在 127.0.0.1
CTXMOOR_DAEMON_ALLOWED_HOSTS=host.docker.internal bun run dev:daemon
```

daemon 留在宿主机：它只绑定 `127.0.0.1`，并且需要宿主机的 Keychain 和文件系统。控制台容器通过 `host.docker.internal` 访问它，所以 daemon 必须放行这个 Host 头。端口和凭据覆盖方式见[安装指南](./apps/docs/src/content/docs/guides/installation.md)。

首次启动时，daemon 会向标准输出打印一次性所有者确认码（5 分钟内有效）。把它粘贴到控制台即可绑定这台机器。

`apps/server` 是 Vercel 入口：它导出 Hono 应用，不在本地端口监听。根目录的 `bun run dev` 会包含它，从而在本地打印环境变量错误——请改用上面的过滤命令。同理，它的 Compose 服务放在 `cloud` profile 后面。

## 接入助手

先在控制台注册一个助手，再把它 MCP 客户端指向网关，并带上签发的密钥：

```json
{
	"mcpServers": {
		"ctxmoor": {
			"type": "http",
			"url": "http://127.0.0.1:8787/mcp",
			"headers": { "Authorization": "Bearer <agent-key>" }
		}
	}
}
```

Codex 使用 TOML：

```toml
[mcp_servers.ctxmoor]
url = "http://127.0.0.1:8787/mcp"

[mcp_servers.ctxmoor.headers]
Authorization = "Bearer <agent-key>"
```

网关暴露 14 个工具：`capability.search`、`capability.request`、`context.pack`、`context.sources`、`context.memory`、`context.search`、`context.answerable`、`context.feedback`、`action.request`、`action.status`、`ontology.search`、`ontology.get`、`ontology.neighbors`、`ontology.stats`。

个人令牌目前只开放**只读子集**；写入和治理作用域虽然记在令牌上，但还没有提供。助手密钥可以使用完整的、基于临时授权的接口。

## 部署

仓库里不带生产域名。

- **控制台（Vercel）**：`apps/web/vercel.mjs` 根据 `CTXMOOR_AUTH_ORIGIN` 和 `CTXMOOR_API_ORIGIN`（回退到 `VITE_AUTH_URL` 和 `VITE_SERVER_URL`）生成重写规则。两者都没设置时构建会失败，而不是发布指向空处的重写。
- **桌面版（Tauri）**：`bun run desktop:build` 从 `CTXMOOR_UPDATER_ENDPOINT` 注入更新端点。不设置时，构建产物没有更新端点，构建过程会打印警告。
- **发布清单**：`scripts/release-manifest.ts` 接收 `--base-url` 或 `CTXMOOR_RELEASE_BASE_URL`。
- **分析**：PostHog 默认关闭，直到访客在同意横幅中允许。没有 token 时横幅不会出现，也不会发送任何数据。

## 验证

```bash
bun run verify   # version:check + db:check + check-types + test
bun run check    # Biome 格式化 + lint（会写文件）
bunx biome ci .  # CI 实际运行的内容
```

`apps/web` 的 `check-types` 会先跑 `vite build`，所以必须设置 `VITE_SERVER_URL`。CI 会为所有必需变量提供占位值。

迁移是**只增不改**的。不要修改已经应用的迁移；新增一条，然后运行 `bun run version:sync`，让生成的版本常量保持一致。

这个项目区分「已实现」「已自动测试」「已在浏览器验证」「已在真机验证」和「完成」。一张截图或一个 mock 响应不能证明闭环跑通。见 [CONTRIBUTING.md](./CONTRIBUTING.md)。

## 安全模型

- daemon 只绑定回环地址。远程访问需要显式开启：自建隧道加一个限定作用域的个人令牌；不内置隧道客户端。
- 凭据以 Keychain 定位符保存。明文不会返回给界面、写入数据库或进入日志。
- 审计写入是同步且失败即关闭的：追加失败时，调用直接拒绝。
- 动作只在审批后执行。`file.write` 有 realpath 逃逸检查；`webhook.post` 只允许 https，并拦截 DNS 重绑定和私有 IP。结果不明的副作用记为 `unknown`，永不重试。
- 错误码映射有两处。`DomainError` 对十个 `*_NOT_FOUND` 码返回 `NOT_FOUND`，对 `SOURCE_NAME_EXISTS` 返回 `CONFLICT`，其余返回 `PRECONDITION_FAILED`（HTTP 412，`apps/daemon/src/errors.ts`）。服务层的 `ContextError` 有自己的一张表——`BAD_REQUEST`、`CONFLICT`、`FORBIDDEN`、`PRECONDITION_FAILED`、`INTERNAL_SERVER_ERROR`（`apps/daemon/src/routers/errors.ts`）。判断时看错误码和消息，不要只看 HTTP 状态。

漏洞请私下报告，见 [SECURITY.md](./SECURITY.md)。

## 已知限制

| 方面     | 限制                                                                                    |
| -------- | --------------------------------------------------------------------------------------- |
| 平台     | 凭据代理和 Cookie 桥接仅支持 macOS；`file` 密钥后端仅供测试                             |
| 桌面版   | Tauri 构建未签名、未公证；只支持 macOS 的 `app`/`dmg` 目标                              |
| 云端     | daemon 与云端不同步。云端只提供 Auth、计费和 AI 代理                                    |
| 知识来源 | Obsidian 和 ima 自带闭环；钉钉、飞书、QMind 和百炼需要各自的 CLI 或 API Key             |
| 动作     | 三个适配器（`file.write`、`webhook.post`、`email.send`）；`email.send` 需要外部邮件桥接 |
| 分享     | 导出包只有预览；`exports.share` 只记录审计，不实际发送                                  |
| 个人令牌 | MCP 的写入/治理作用域尚未提供                                                           |
| 测试     | 没有浏览器或端到端测试；控制台 UI 没有组件测试                                          |
| 分发     | daemon 未发布为软件包，也未容器化；Compose 只覆盖 Postgres、Auth 和控制台               |

## 贡献

见 [CONTRIBUTING.md](./CONTRIBUTING.md) 和 [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md)。产品规格在 `design/ow-context-platform/`。

## 许可

[Apache-2.0](./LICENSE)。
