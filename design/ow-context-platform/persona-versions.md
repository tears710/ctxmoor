# S40 受控改进：人格版本提案与回滚

| 项 | 内容 |
| --- | --- |
| 状态 | 已实现（2026-12-07）：提案、试用、接受、拒绝、回滚与版本历史 |
| 目标 | 配置资产变更走人工门禁；可试用、可复评、可回滚，不扩大权限 |
| 代码 | `services/persona-version-service.ts`、`routers/personas.ts`、人事页版本区 |
| 边界 | 只改 `twins.persona` 文本；不动任务包、Grant、Lease、模型权重，也不重放动作 |

## 1. 状态机

| 状态 | 含义 | 允许操作 |
| --- | --- | --- |
| `active` | 当前生效版本 | 作为回滚目标 |
| `proposed` | 待批准提案 | 批准试用 / 拒绝 |
| `trial` | 试用中，已应用到 twin | 接受 / 拒绝（恢复上一 active） |
| `archived` | 历史版本 | 不直接操作 |
| `rejected` | 已拒绝 | 不直接操作 |

- 基线：首次访问自动生成 v1（内容取当前 twin.persona），状态 active。
- 同一 twin 同时只允许一个 proposed/trial。
- 接受会把旧 active 归档；回滚会以当前 active 的 parent 内容生成**新版本**并归档当前版本，历史不丢。

## 2. 事务与安全

- 状态变更全部在 SQLite 事务内完成。
- 试用/接受/拒绝试用会同步 `twins.persona`；拒绝试用恢复上一 active 内容。
- 不改 `grantIdsJson`、`packId`、`scopesJson`；测试断言授权不变。
- 内容长度 1–4000；提案备注最多 500。

## 3. 验证

| 用例 | 证据 |
| --- | --- |
| 提案不立即生效 | proposed 时 twin.persona 不变 |
| 批准试用 | twin.persona 切到候选内容 |
| 接受 | 候选 active，旧版本 archived |
| 拒绝试用 | twin.persona 恢复旧 active |
| 回滚 | 生成新 active（旧内容），备注 rollback to vN |
| 单提案限制 | 第二个提案被拒绝 |
| 浏览器 | 真实 twin 完成 propose → approve → accept → rollback，版本历史正确 |

## 4. 后续

- 试用期与复评阈值可配置，接入 S39 评测结果。
- 人格差异对比（diff）与回滚前确认弹窗。
- 扩展到其他配置资产（Skill 指令、Pack 模板）时复用同一版本模型。