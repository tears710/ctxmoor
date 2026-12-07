# M3 S39：任务包质量评测

| 项 | 内容 |
| --- | --- |
| 状态 | 已实现（2026-12-07）：可复算指标、判定、基线对比、结果落库；实际消费反馈与测试集版本待接 |
| 目标 | 冻结版本可重复评测；样本不足明确未验证；回归可看见 |
| 代码 | `services/pack-evaluation.ts`、`routers/evaluations.ts`、`/context/quality` |
| 边界 | 只读评测，不改 Claim、不重发动作、不改模型权重 |

## 1. 指标

| 指标 | 口径 |
| --- | --- |
| 事实数 | 版本 `claimIds` 对应仍存在的 Claim |
| 证据覆盖 | 至少一条 evidence 的 Claim 占比 |
| 冲突组 | 同 subject + predicate + scope 下出现多个 normalizedHash |
| 失效事实 | status=`stale` |
| 删除来源 | 证据引用来源 status=deleted 或 deletedAt 非空 |
| 失效证据 | 证据快照 status≠active |
| Scope 越界 | Claim scope 不被任务包 scope 覆盖 |
| token 成本 | 版本 stats 的 tokenEstimate，缺失时按预览长度估算 |

## 2. 判定

| 判定 | 条件 |
| --- | --- |
| `insufficient` | 事实数 < 最少样本数（默认 3） |
| `blocked` | 存在失效事实、删除来源、失效证据或 Scope 越界 |
| `warn` | 证据覆盖 < 80% 或存在冲突组（且未 blocked） |
| `pass` | 其余情况 |

- 判定不依赖模型自报，全部来自数据库与版本内容。
- 同一版本可多次评测，每次生成新记录；指标可复算。

## 3. 分发门禁

| 最新评测 | 门禁 | 行为 |
| --- | --- | --- |
| `pass` / `warn` | 允许 | 正常分发与 MCP 读取 |
| `blocked` | 硬阻断 | 派生来源在 `context.memory` / `context.search` 中被过滤；显式指定则 `DENIED` |
| `insufficient` / 无评测 | 未验证 | 标记未验证，不硬阻断 |

- `evaluations.gate` 返回 `verdict / allowed / hardBlocked / reasons`。
- 门禁以**最新一次评测**为准；补跑一次 `pass` 可解除硬阻断。
- 质量页展示「分发门禁」状态与原因；任务包列表对 blocked 版本显示「质量阻断」并禁用自动跟随。
- 启用任务包自动跟随时，当前版本若为 `blocked` 直接拒绝；补跑 `pass` 后放行。

## 4. 基线对比

可选同包旧版本作为基线，记录：

| 字段 | 含义 |
| --- | --- |
| `deltas` | 事实数、证据覆盖、冲突、失效、删除来源、token 成本的变化 |
| `regressions` | 覆盖下降 >5%、冲突/失效/删除来源上升、token 成本上涨 >20% |

跨包或非旧版本基线直接拒绝。

## 5. 验证

| 用例 | 证据 |
| --- | --- |
| 健康版本 | 3 事实全有证据 → `pass` |
| 样本不足 | 1 事实 → `insufficient` |
| 覆盖回归 | 3 事实 2 证据 → `warn`，基线回归含 `evidence_coverage_down` |
| 冲突 | 同 subject/predicate 多 hash → `warn` |
| 删除来源 | 来源软删 → `blocked`，问题切片含 `deleted_source` |
| 浏览器 | 真实任务包 v1 评测为 `insufficient`（2 条），结果与历史落库 |

## 6. 后续

- 接入真实消费/引用反馈作为测试集切片（S32A/S35A），区分自报与人工确认。
- 增加安全/成本阈值可配置与通知。
- 门禁已接入 MCP 读取；后续可扩展到发布/授权入口与通知。