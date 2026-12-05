## 全局约定
- 先读 design/ow-context-platform/m1-tech-spec.md，按其契约实现；冲突先在票内评论。
- 分支 feature/CTX-<n>-<slug>，不推 main，提交信息带票号。
- 测试 bun test；交付前 bun run check-types 与 Biome 通过。
- 禁止写入真实个人数据、密钥、内网地址；扫描只用 fixtures。
- 共享文件单主：根 package.json / bun.lock / turbo.json / packages/ui 非本票范围不得改，确需改先在 CTX-1 评论声明。
- 完工评论须含：变更文件清单、测试输出、接口或 schema 变更点、遗留风险。

## 正文
对应 product-backlog.json 的 S01–S03，覆盖 R01 与运行基础；按 Spec 的契约、布局、数据模型和所有者守卫实施，待 H0 确认。

1. S01：共享 zod/状态/必需依赖标记、权限纯函数与 12 表 SQLite 版本化约束；只用临时库验证迁移。
2. S02：daemon 仅绑 127.0.0.1:8787，healthz、服务注入、假会话/保险箱、MCP 握手探针与正常停止。
3. S03：Better Auth 服务端会话校验、同源 auth/trpc 入口、本机绑定、本机交互确认、Origin/CSRF；单独 Owner token 或 Agent Key 不得管理。
4. 无法验证人类会话时拒绝管理写操作，不实施自造离线登录；根配置/lock 仍由本票单主修改，线上配置不得自动变更。

DoD：迁移/握手与身份隔离原始输出；未登录、错所有者、会话过期/不可用、首次绑定错误均拒绝。H0 待确认，不把设计或测试桩标为实际登录链路已通过。
