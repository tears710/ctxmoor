# M2 动作执行闭环（S34–S36 / S35A）

| 项 | 内容 |
| --- | --- |
| 状态 | 已实现（2026-12-07）：审批后执行、幂等回执、unknown 终态、MCP 接线与审批页回执 |
| 目标 | AI 提议 → 人放行 → 只执行一次 → 有回执 → 可审计；未知结果不盲目重发 |
| 代码 | `services/action-executor.ts`、`routers/actions.ts`、`mcp/tools.ts`、`governance.tsx` |
| 边界 | 当前只提供本地 `file.write` 适配器；外部动作（邮件/发布/支付）需另接并逐项授权 |

## 1. 状态机

| 状态 | 含义 | 允许的下一步 |
| --- | --- | --- |
| `pending` | G3 或强制人工，等待 Owner | 批准 / 拒绝 |
| `approved` | 已放行、尚未执行 | 执行（仅一次） |
| `executing` | 已派发、结果未回 | 等待；超过 10 分钟视为 unknown |
| `executed` | 成功并已存回执 | 终态；重复调用返回同一回执 |
| `failed` | 已知未生效（校验失败、无适配器） | 终态；人工处理后可新建请求 |
| `unknown` | 副作用可能已发生 | 终态；先对账，禁止自动重试 |
| `denied` / `cancelled` | 未执行 | 终态 |

## 2. 执行规则

- 只有 `approved` 能进入执行；`pending` 先审批。
- 幂等键是请求 ID：`executed` 再次调用只返回回执，不重复执行；单进程内并发调用由 in-flight 集合去重。
- `unknown` 与 `failed` 都是终态；`executing` 超过 10 分钟自动转 `unknown`，用于进程重启后的对账。
- 无适配器的动作类型记为 `failed`（`unsupported action type`），不会伪装成功。
- 自动放行（G1/G2）只有在 daemon 注册了对应适配器时才立即执行；否则保持 `approved` 等待接线。
- 每次裁决与执行都写审计；回执写入 `action_requests.receipt_json`、`executed_at`、`execution_error`。

## 3. 本地适配器：file.write

| 项 | 规则 |
| --- | --- |
| actionType | `file.write` |
| payload | `{ path, content }`，缺一拒绝 |
| 沙箱 | `CTXMOOR_ACTION_DIR`，默认 `~/.ctxmoor/actions` |
| 越界 | 绝对路径或相对路径解析后必须落在沙箱内；`..` 与符号链接逃逸拒绝 |
| 落盘 | 同目录临时文件 + rename，文件 0600、目录 0700 |
| 回执 | `{ kind, path(相对沙箱), bytes, sha256 }` |

## 4. 调用面

- MCP `action.request`：自动放行且可执行时直接返回 `executed` 与回执；G3 返回 `pending`。
- MCP `action.status`：返回状态、回执、执行时间与错误。
- tRPC `actions.decide`：批准即执行；拒绝只落审计。
- tRPC `actions.execute`：对遗留 `approved` 请求手动执行，幂等。
- 审批页：显示 pending / executed / failed / unknown，详情展示执行回执与错误，`approved` 可手动执行。

## 5. 验证

| 用例 | 证据 |
| --- | --- |
| 自动放行→执行→回执 | 单测 + 浏览器 `file.write` 实际落盘 |
| G3 人工批准→执行 | 浏览器批准后 DB 状态 `executed` 并含回执 |
| 幂等 | 重复执行只调用一次适配器 |
| unknown 终态 | 适配器抛 unknown 后再次调用不重试 |
| 越界与不支持 | `../` 与未知类型分别 `failed` |

## 6. 后续

- 接外部适配器（邮件、Webhook、发布）时复用同一适配器接口，并纳入 G3 与逐项授权。
- unknown 对账目前靠人工；后续补按 actionType 的查询/核对工具。
- 回执字段需要按适配器做脱敏评审，避免把外部响应中的敏感内容入库。