## 全局约定
- 先读 design/ow-context-platform/m1-tech-spec.md，按其契约实现；冲突先在票内评论。
- 分支 feature/CTX-<n>-<slug>，不推 main，提交信息带票号。
- 测试 bun test；交付前 bun run check-types 与 Biome 通过。
- 禁止写入真实个人数据、密钥、内网地址；扫描只用 fixtures。
- 共享文件单主：根 package.json / bun.lock / turbo.json / packages/ui 非本票范围不得改，确需改先在 CTX-1 评论声明。
- 完工评论须含：变更文件清单、测试输出、接口或 schema 变更点、遗留风险。

## 正文
按 m1-dispatch.md 的 R01–R12、S01–S23/S12A 与 M1 Spec 交付垂直切片：Better Auth 登录后，在无业务来源条件下完成两类 Agent 纳管、受控调用、越权拒绝、能力申请裁决、回收与只读回放。登录与激活分段计时，不隐藏登录失败；无法验证人类会话时拒绝管理写操作，不能用 Owner 口令绕过。

本票只承载协调与契约确认，子票 CTX-2–CTX-9 为容器，按 product-backlog.json 的 S 故事依赖推进。原编号不表示本轮已创建或派发远程票；状态待人工审核、未实施。

验收：R01–R12 对应故事与 A1–A7 全部有原始输出，CTX-9 记录 H0/H1 关闭情况；未做真机或只通过 mock 不得填全绿。M2/M3 保留在本地后续待办，不塞入 M1。
