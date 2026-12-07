# 本地目录树、Cookie 桥接与扫描分页

| 项 | 内容 |
| --- | --- |
| 状态 | 设计已确认（2026-12-07），待实现 |
| 目标 | 本地目录按家目录懒加载并支持展开/收起；按扫描到的 Agent 分组给出建议并批量纳管；Cookie 桥接先授权再自动读取 Chromium Cookie 与站点地址；扫描结果按 Agent 筛选并游标分页 |
| 代码 | 计划：`services/local-discovery.ts`、新增 `services/cookie-bridge.ts`、`scanner/service.ts`、`routers/sources.ts`、`routers/scan.ts`；`routes/context/local-files.tsx`、`cookie-bridge.tsx`、`skills-mcp.tsx`、`memory-knowledge.tsx` |
| 边界 | 只读；Cookie 明文不离开 daemon；首版 macOS + Chromium 系（Chrome / Edge / Arc / Brave）；扫描仍受条目与深度上限约束 |

## 1. 本地目录树

### 1.1 接口

新增 `sources.discoverLocalChildren({ path })`（`domainProcedure`）：

| 项 | 规则 |
| --- | --- |
| 路径校验 | 绝对路径；`realpath` 后必须位于家目录内；拒绝符号链接逃逸与文件路径 |
| 内容 | 只返回名称、类型、大小、`ingestable`、`skip`；不打开文件正文 |
| 跳过 | 隐藏文件、`SKIP_DIRS`、敏感文件名（复用 `local-discovery.ts` 现有规则） |
| 上限 | 单次 500 条子项；超出置 `truncated: true`，不递归 |
| 响应 | `{ path, parent, nodes, truncated }` |

旧的 `sources.discoverLocal` 保留，供现有调用与测试使用；`local-files` 页面切换到新接口。

### 1.2 树交互

- 根节点为家目录 `~`，默认展开一级；桌面 / 文稿 / 下载高亮为常用项。
- 每个目录节点可展开 / 收起；子节点首次展开时按需加载，已加载结果在会话内缓存。
- 勾选只对目录生效；父目录勾选代表“递归纳入”，与现有 `local_file` 同步语义一致。

### 1.3 Agent 建议

- 数据来源：最近一次扫描结果中的 `memory` / `knowledge` 候选，候选 `detail.client` 为 Agent，`detail.root` 为建议根路径。
- 树节点路径等于或位于某个建议根下时，显示「{Agent} · {memory|knowledge}」徽标。
- 树上方按 Agent 聚合：「Claude Code · 3 个建议目录」+ 一键全选 / 取消；未关联任何 Agent 的目录只展示、默认不勾选。
- 纳管动作沿用「接入所选」创建 `local_file` 源并同步；Agent manifest 导入仍只走「记忆与知识」页，两处不重复建源。

### 1.4 安全边界

- 家目录之外一律拒绝；不跟随符号链接。
- 只返回元数据；敏感名与隐藏项只计数、不展开。
- 单次条目上限防大目录卡死；错误只返回稳定原因，不回显完整路径之外的系统信息。

## 2. Cookie 桥接

### 2.1 交互

1. 选择浏览器与配置文件（Chrome / Edge / Arc / Brave，读取可用 profile）。
2. 选择站点：列出该 profile 中有 Cookie 的域名（只含域名、条数、最近时间，不含 Cookie 值），支持搜索。
3. 展示授权说明（读取范围、只写本机凭据库、不回传明文），确认后调用导入；系统钥匙串可能弹一次授权。

保留「手动粘贴 Cookie」作为折叠备选，现有创建逻辑不变。

### 2.2 接口

| 接口 | 输入 | 输出 |
| --- | --- | --- |
| `cookieBridge.browsers` | 无 | `[{ id, name, profiles: [{ id, label, available }] }]` |
| `cookieBridge.sites` | `{ browser, profile }` | `[{ host, cookieCount, lastSeenAt }]`（无 Cookie 值） |
| `cookieBridge.import` | `{ browser, profile, host, name?, scopes, path? }` | `{ sourceId, host, cookieCount }` |

`import` 在 daemon 内完成：复制浏览器 Cookies 库到临时目录 → 经 `security find-generic-password` 取 Safe Storage 密钥 → 解密 v10 → 过滤 host 并拼接 Cookie 头 → 写入凭据库 → 创建 `cookie_http` 源（URL 默认 `https://{host}`，可带路径）→ 同步。前端不接触 Cookie 明文。

### 2.3 容错

| 情况 | 行为 |
| --- | --- |
| Cookies 库被占用 | 复制后读取，避免锁冲突 |
| 无钥匙串项 / 用户拒绝 | 明确提示「未获得浏览器授权」，不重试 |
| 单条 Cookie 解密失败 | 跳过并计数，成功数 > 0 继续 |
| 零 Cookie / 域名不匹配 | 报错并提示换站点或改用手动粘贴 |
| 同步失败 | 源保留为 `active`，错误落到 `lastError`，可重试 |

### 2.4 安全与审计

- Cookie 明文只存在于 daemon 内存与凭据库密文；日志、审计、tRPC 响应均不含值。
- 审计只记录 host、条数与结果。
- 首版仅 macOS Chromium 系；Windows / Safari / Firefox 后续。

## 3. 扫描分页与 Agent 筛选

### 3.1 接口

`scan.result` 输入扩展为 `{ id, cursor?, limit?(1–100，默认 20), kind?, client? }`，输出：

| 字段 | 含义 |
| --- | --- |
| `candidates` | 当前页候选 |
| `total` | 过滤后的总数 |
| `nextCursor` | 下一页游标；无更多为 `null` |
| `filters` | `{ clients: string[], kinds: string[] }`，供前端筛选器 |

- 游标为稳定 key（`kind | client | name | configPath`）的 base64；先过滤后分页。
- 不传 `cursor/limit` 时返回第一页（20 条），保持排序稳定。
- `scan.import` 契约不变，仍按选中 key 精确导入并在服务端复核。

### 3.2 前端

- `skills-mcp` 与 `memory-knowledge` 统一：`kind` / `client` / `q` / `cursor` 写入 URL search params。
- 新增 Agent 下拉（来自 `filters.clients`）与分页条（上一页 / 下一页 / 每页条数）；`memory-knowledge` 补齐 Agent 筛选。
- 勾选跨页累积（Set of keys）；提供「全选当前页」；导入只提交已选 key。

## 4. 组件与依赖

| 能力 | 采用 | 说明 |
| --- | --- | --- |
| 目录树 | `@headless-tree/react` | 无样式、可访问、支持懒加载；样式沿用现有玻璃风。若评审要求零新依赖，退回现有递归组件加折叠 + ARIA |
| Cookie 解密 | daemon 薄适配器 | `security` + `bun:sqlite` + `node:crypto`（AES-128-CBC / PBKDF2）；读取器可注入，测试无需真实钥匙串 |
| 分页 | TanStack Query `useInfiniteQuery` + shadcn `Pagination` | 游标式用上一页/下一页；分页条按 CLI 补装到 `packages/ui` |
| 授权弹窗 / 选择器 | Base UI（`@base-ui/react`） | Dialog / AlertDialog / Select / Combobox 加 shadcn 包装，不引新框架 |
| 站点搜索 | Base UI Combobox | 域名列表本地过滤，不上传 |

## 5. 验证

| 用例 | 证据 |
| --- | --- |
| 树懒加载 | 家目录展开一级；子目录首次展开有加载态；越界路径与符号链接被拒 |
| Agent 建议 | 扫描出 Claude/Codex 记忆目录后，树出现对应徽标；按 Agent 全选只勾选匹配目录 |
| Cookie 导入 | 真实 Chrome 站点：授权后生成 `cookie_http` 源并同步成功；前端只显示域名与条数 |
| Cookie 失败 | 拒绝授权、零 Cookie、库被占用三种情况有明确提示且不产生半成品源 |
| 分页 | 两个页面翻页顺序稳定、筛选后 `total` 与翻页一致、跨页勾选导入只含所选 key |
| 回归 | daemon 全量测试、web `tsc` 与现有测试通过 |

## 6. 后续

- Windows / Safari / Firefox Cookie 读取。
- 自定义根目录与树节点虚拟化。
- 浏览器 Cookie 变化检测与过期提醒（不自动刷新）。