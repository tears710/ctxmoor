## 全局约定
- 先读 design/ow-context-platform/m1-tech-spec.md，按其契约实现；冲突先在票内评论。
- 分支 feature/CTX-<n>-<slug>，不推 main，提交信息带票号。
- 测试 bun test；交付前 bun run check-types 与 Biome 通过。
- 禁止写入真实个人数据、密钥、内网地址；扫描只用 fixtures。
- 共享文件单主：根 package.json / bun.lock / turbo.json / packages/ui 非本票范围不得改，确需改先在 CTX-1 评论声明。
- 完工评论须含：变更文件清单、测试输出、接口或 schema 变更点、遗留风险。

## 正文
对应 S12A/S12/S13 / R09，依赖 CTX-4/5 相关服务。先实现所有者 agents.register/list/pause/resume/rotateKey/revokeKey，Key/状态/关联 Lease 回收与审计事务提交，失败不部分生效；再完成协议守卫和五个薄处理器。

- Streamable HTTP /mcp、独立 Agent Key 哈希、暂停/吊销拒绝；浏览器会话不能替代 Agent 鉴权。
- 初始化/申请/取包/消费分开：取包不要求先有 Lease；能力申请不要求目标消费 Grant，但仍需申请行为允许策略；消费逐次校验 leaseToken/版本/Scope/策略。
- 仅 capability.search、capability.request、context.pack、action.request、action.status；状态只查本 Agent；M1 业务外发返回 not_available_in_phase。
- 限流与大小边界、明确拒绝原因、deny/审计、日志移除原 token；接入片段不自动覆盖配置。

DoD：五工具正例，申请启动、批准后重新取包、跨 Agent、暂停/吊销、过期/版本失效、缺必需授权与限流反例；不得注册未实现的 M2 数据工具。
