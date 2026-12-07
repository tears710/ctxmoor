# Agent 会话与明细日志作为上下文

| 项 | 内容 |
| --- | --- |
| 状态 | 范围已确认（2026-12-07，三层全做），待实现 |
| 目标 | 把 Agent 对话记录、网关用量日志与原生会话文件只读接入为上下文来源；可按 Agent / 日期 / 会话筛选，默认不导入正文 |
| 数据源 | magpie `gateway-conversations`、`usage.jsonl`；Codex `~/.codex/sessions`；Claude Code `~/.claude/projects`；Qoder `~/.qoder-cn/logs/sessions` |
| 边界 | 平台不接管 Agent 对话 Runtime；只读消费；正文默认关闭；密钥/Token 不入库 |

## 1. 数据源与格式

| 源 | 路径 | 形态 | 体量（本机） |
| --- | --- | --- | --- |
| magpie 对话 | `~/.config/magpie/gateway-conversations/<日期>/<hash>/turns.jsonl` | 每行 `agent / session / time / model / status`，`input[]`（system/user）、`output[]`（thinking/assistant/tool） | 261MB / 139 会话 |
| magpie 用量 | `~/.config/magpie/usage.jsonl` | 每行 agent、provider、model、in/out tokens、耗时、状态 | 25MB |
| Codex | `~/.codex/sessions/<年>/<月>/<日>/rollout-*.jsonl` | `session_meta` + `response_item`（role/content） | 111MB |
| Claude Code | `~/.claude/projects/<project>/<session>.jsonl` | `type: user/assistant`，`message.role/content` | 584KB |
| Qoder | `~/.qoder-cn/logs/sessions/<project>/<session>/segments/*.jsonl` | 事件日志 `level/seq/type/data`，不是成品对话 | 1.0GB 日志 |

- magpie 数据目录可用 `magpie data` 查看，支持 `MAGPIE_HOME` 覆盖。
- Qoder 首版只做“明细日志/索引”，正文提取等格式稳定后再开。

## 2. 统一模型

复用 `knowledge_base` 来源的完整生命周期（同步、暂停、版本、隔离、删除），新增 provider `agent_session`：

| 字段 | 规则 |
| --- | --- |
| `engine` | `magpie` \| `codex` \| `claude_code` \| `qoder` |
| `agents[]` | 仅导入指定 Agent；空表示全部 |
| `since` | 只导入该日期之后的会话（默认 30 天） |
| `includeContent` | 默认 `false`：只入索引与用量；`true` 才写正文 |
| `includeToolOutputs` | 默认 `false`；工具输出/thinking 原文需显式打开 |
| `includeDiagnostics` | magpie app 日志（不含 prompt/回复）默认关 |
| `maxSessions` | 单次同步上限（默认 200） |
| `retentionDays` | 正文保留天数；超期只在隔离区等待删除，不自动升格为记忆 |

source 名称与 scope：

- 文档路径：`agent-session/<engine>/<agent>/<date>/<session>.md`
- scope：`source:agent-session:<engine>:<agent>`（可按日期再细分）
- MCP 默认拒绝读取；需要显式授权后才进入 `context.memory/search`。

## 3. 文档映射

### 3.1 会话正文（`includeContent=true`）

- 每个 session 一篇 Markdown：frontmatter（engine、agent、model、session、起止时间、轮数、状态），正文按 turn 输出 `## turn N`。
- 默认剔除：`role=system`、`kind=thinking`、工具原始输出；保留 user / assistant 文本。
- `includeToolOutputs=true` 时工具输出只保留名称 + 参数摘要（截断 2KB），不保留原始请求体。
- 单篇上限 200KB，超出截断并在 frontmatter 标记 `truncated`。
- 全部文本先走现有 `redact()`（密钥、Token、Cookie），再加密落库。

### 3.2 索引与用量（`includeContent=false`）

- 会话索引：`agent-session/<engine>/index/<date>.json`，一条记录含 agent、session、时间、模型、轮数、状态。
- magpie 用量：`agent-session/magpie/usage/<YYYY-MM>.json`，按 agent/model 聚合 token 与耗时；不落原始 prompt。

## 4. 安全与授权

- **默认关闭正文**；接入向导必须显式勾选，并展示将读取的文件数、字节数与时间范围。
- 会话内容视为不可信输入：不自动提炼为记忆 claim，不自动生成任务包；需要人工在词条整理页确认。
- 加密沿用 AES-256-GCM；删除走隔离区 + 保留期；同步只读，绝不写回 Agent 目录。
- 审计只记录引擎、Agent、会话数、字节数，不记录正文片段。
- 远端 MCP 读取走现有 grant + scope，不因“是我的对话”而放宽。

## 5. 接入界面

- 「知识库」页新增「Agent 会话与日志」卡片：选择引擎 → Agent 多选 → 时间范围 → 是否导入正文/工具输出 → 预览（会话数、字节数）→ 接入并同步。
- 已有来源沿用通用来源列表：显示引擎、Agent、会话数、最近同步；可暂停、同步、删除。
- 「原始文件」页可展开单个 session 文档；用量文档只读展示。

## 6. 增量与保留

- 游标按 session 文件 `mtime + sessionId`；已导入会话跳过，新增/变更会话增量同步。
- 每轮同步先建索引，再按 `includeContent` 决定是否写入文档正文。
- `retentionDays` 到期只把来源标记为过期并移入隔离区，等待现有保留策略清理。

## 7. 测试

| 用例 | 证据 |
| --- | --- |
| magpie turns 解析 | fixture 覆盖 system/user/assistant/thinking/tool，默认只保留 user/assistant |
| Codex rollout 解析 | session_meta + response_item 提取模型、cwd、对话文本 |
| Claude JSONL 解析 | user/assistant 消息与时间戳 |
| Qoder 日志索引 | 事件流只生成索引，不误当对话正文 |
| 脱敏 | 含 sk- / Bearer / Cookie 的 fixture 入库后原文不可见 |
| 范围 | 未授权 scope 的 MCP 读取被拒；默认正文关闭时无文档正文 |
| 增量 | 同一会话二次同步不重复建文档 |

## 8. 分期实现（三层全做）

1. **P1 magpie**：用量 + 会话索引 + 可选正文（默认关）。
2. **P2 原生 Codex / Claude**：会话 JSONL 适配，共用同一 provider 与文档映射。
3. **P3 Qoder**：先接入事件日志索引；确认对话正文格式后再开正文。

## 9. 待确认

- Qoder 对话正文实际存放位置（当前 `logs/sessions` 是事件流）；若只保留事件日志，则 Qoder 首版仅提供明细日志。
- 会话正文是否需要“按轮分片”以提升检索命中（当前设计为每 session 一篇，超出 200KB 截断）。