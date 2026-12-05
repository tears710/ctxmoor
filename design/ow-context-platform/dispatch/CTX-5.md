## 全局约定
- 先读 design/ow-context-platform/m1-tech-spec.md，按其契约实现；冲突先在票内评论。
- 分支 feature/CTX-<n>-<slug>，不推 main，提交信息带票号。
- 测试 bun test；交付前 bun run check-types 与 Biome 通过。
- 禁止写入真实个人数据、密钥、内网地址；扫描只用 fixtures。
- 共享文件单主：根 package.json / bun.lock / turbo.json / packages/ui 非本票范围不得改，确需改先在 CTX-1 评论声明。
- 完工评论须含：变更文件清单、测试输出、接口或 schema 变更点、遗留风险。

## 正文
对应 S08–S10 / R06/R07/R10。基础依赖 CTX-2，授权/凭据可先以固定契约假依赖开发；最终验收接 CTX-4 基础接口，不互设整票循环。

- Pack 草稿→预览→生效→过期/撤销；taskId/输入/能力/授权版本绑定预览指纹，空任务/空授权不能激活，无业务来源也可完成能力包。
- Lease 绑定 Agent、Pack revision 及 Grant/ToolGrant/凭据版本，默认 30 分钟，上限 24h 且不晚于任一依赖到期；依赖变化使旧许可失效。
- 调度前审计失败不执行；调度后回执或结果落账不确定标记 unknown 并核对，不盲目重发。M1 本机变更用事务保证，外部执行随 M2。
- activation_evidence 覆盖 load/cite/call/deny/writeback，绑定 taskId/traceId；复制片段不计激活，回放只读历史不重新执行。新增细节按架构 v3.0 与 Spec 修订评审后实现。

DoD：集成测试含过期 Pack、过期 Lease、撤销后不可用、replay 时间序完整。
