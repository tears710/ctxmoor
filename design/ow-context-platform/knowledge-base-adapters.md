# 知识库适配器：六类来源一次性接入

| 项 | 内容 |
| --- | --- |
| 状态 | 已实现（2026-12-07）：统一适配层 + 六类 provider；Obsidian 端到端实测；其余按本机登录态/凭据如实标记 |
| 目标 | 新增知识库来源只做一次接入动作，正文仍走加密快照、版本与删除链路 |
| 代码 | `apps/daemon/src/services/knowledge-adapters.ts`、`sources.createKnowledgeBase`、`/context/knowledge-bases` |
| 边界 | 只读来源；不写回平台；平台密钥只从环境变量/本机登录态读取，不入库、不回显 |

## 1. Provider 一览

| Provider | 方式 | 必需配置 | 收录方式 | 当前就绪条件 |
| --- | --- | --- | --- | --- |
| `obsidian` | 本地目录 | `path` | 递归读取 `.md/.markdown/.txt` | 目录存在 |
| `ima` | 本地导出目录 | `path` | 同上（ima 导出为 Markdown/文本后放入目录） | 目录存在 |
| `dingtalk_doc` | 本机 `dws` CLI | `workspaceId`，可选 `folderId` | `wiki +node-list` → `doc +fetch` | `dws auth status` 通过 |
| `feishu_doc` | 本机 `lark-cli` | `workspaceId`（wiki spaceId），可选 `folderId` | `wiki +node-list` → `docs +fetch --doc-format markdown` | `lark-cli auth status --json` 通过 |
| `qmind` | QMind MCP stdio | `command` 或 `CTXMOOR_QMIND_MCP`，可选 `notebookId` | MCP `list_notebooks` → `list_sources` → `read_source` | 已配置 MCP 桥 |
| `bailian` | HTTP 检索 | `workspaceId`、`agentId`、查询词；API Key 环境变量 | `POST /api/v1/indices/knowledge/search` 拉取知识切片 | `DASHSCOPE_API_KEY`（或指定变量）存在 |

## 2. 统一约束

- 最多 50 个文件/切片、单文件 1 MB，按名称前缀区分来源（`obsidian/`、`dingtalk/` 等）。
- 收录后写入 `knowledge_base` 来源，复用 `source_snapshots` 的 AEAD 加密、不可变版本、delete/purge 与隔离区留存。
- `configSummary` 暴露 provider / workspaceId / agentId 等非敏感字段；API Key 永不进入 config 或数据库。
- 百炼是**检索切片**接入，不是全库导出；查询词在配置中显式给出，避免无边界抓取。
- QMind 依赖 Qoder 注入的 MCP 桥；未配置时保持「待配置」，不猜测凭据或读取 Qoder 私有数据目录。

## 3. 验证与状态

| Provider | 证据 | 状态 |
| --- | --- | --- |
| Obsidian | 浏览器创建来源并同步 2 个文件；快照为密文 | ✅ 端到端通过 |
| ima | 复用本地目录收集器，单测覆盖 | ✅ 代码通过，待真实导出目录 |
| 钉钉文档 | `dws auth status` 探活通过；单测用假 runner 覆盖 node-list/fetch 解析 | ✅ 就绪，未拉取真实正文 |
| 飞书文档 | 单测覆盖解析；本机 `lark-cli` 未登录 | 🟡 待用户 `lark-cli auth login` |
| QMind | 探活与 MCP 客户端代码路径已实现 | 🟡 待配置 `CTXMOOR_QMIND_MCP` |
| 百炼 | 单测用假 fetch 验证 Bearer 与切片解析 | 🟡 待配置 API Key / workspaceId / agentId |

## 4. 增量同步

- 来源 config 保存 `syncCursor`：已见过的最大远端更新时间。
- 钉钉取节点 `updateTime`，飞书取 `obj_edit_time/update_time`（秒级自动换算毫秒）。
- 适配器拿到已知路径集合与水印：未变化的文档只返回元数据、不拉取正文；来源同步保留原快照。
- 节点列表仍完整遍历，用于发现删除/改名；改名会生成新路径并移除旧条目。
- 水印取本轮最大值，失败不会回退；本地目录、ima、百炼与 QMind 不受影响。

## 5. 后续

- 知识库页面已支持「重新同步 / 暂停 / 恢复 / 移除」，移除进入隔离区并可彻底删除。
- 钉钉/飞书已按更新时间增量拉取；后续可补服务端变更流或按目录水印细分。
- 百炼全库文档清单需要 OpenAPI AccessKey 签名，暂以检索切片为最小闭环。