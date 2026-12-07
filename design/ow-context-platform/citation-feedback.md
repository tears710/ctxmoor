# S32A 引用反馈与人工确认

| 项 | 内容 |
| --- | --- |
| 状态 | 已实现（2026-12-07）：Agent 自报、Owner 确认/质疑、评测只采信确认结果 |
| 目标 | 实际引用反馈进入评测，但自报不等于事实 |
| 代码 | `services/citation-feedback.ts`、MCP `context.feedback`、`routers/feedback.ts`、质量页反馈区 |
| 边界 | 反馈只引用已授权来源/Claim；不写回来源、不自动改 Claim |

## 1. 上报

MCP `context.feedback`：

| 字段 | 说明 |
| --- | --- |
| leaseToken | 必须有效；重新校验授权 |
| outcome | `adopted` / `conflict` / `insufficient` |
| sourceId / snapshotId / claimId | 至少一个，且必须在 lease 授权范围内；Claim 需有授权来源证据 |
| path / query / note | 可选，入库前脱敏 |

Agent 自报后状态为 `reported`，不会直接改变评测判定。

## 2. 人工确认

- Owner 在质量页反馈区选择「确认」或「质疑」。
- 只有 `confirmed` 的冲突/证据不足才计入评测：`warn`，并生成 `feedback_conflict` / `feedback_insufficient` 问题切片。
- `disputed` 只保留记录，不影响判定。
- 每次确认/质疑写审计。

## 3. 评测接入

| 指标 | 口径 |
| --- | --- |
| feedback.reported / confirmed / disputed | 按状态计数 |
| feedback.adopted / conflict / insufficient | 按自报结果计数 |
| confirmedConflicts / confirmedInsufficient | 只统计已确认项 |
| 判定影响 | 已确认冲突或证据不足 → `warn`（blocked 优先级更高） |

反馈通过 `claimId ∈ 版本 claimIds` 或 `snapshotId ∈ 版本证据快照` 归入版本。

## 4. 验证

| 用例 | 证据 |
| --- | --- |
| MCP 上报 | 授权来源自报 `adopted` → `reported`；未授权来源拒绝 |
| 自报不改变判定 | 仅 self-reported 冲突时评测仍 `pass` |
| 确认后计入 | 确认冲突后评测 `warn`，问题切片含 `feedback_conflict` |
| 浏览器 | 质量页显示反馈、确认后状态更新，仪表显示确认冲突数 |

## 5. 后续

- 反馈可扩展到具体引用片段（chunk/citation ref）与任务结果。
- 质疑原因可结构化，作为 Claim 复审输入。
- 真实消费测试集与 S39 基线版本联动。