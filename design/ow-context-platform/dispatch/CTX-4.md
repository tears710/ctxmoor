## 全局约定
- 先读 design/ow-context-platform/m1-tech-spec.md，按其契约实现；冲突先在票内评论。
- 分支 feature/CTX-<n>-<slug>，不推 main，提交信息带票号。
- 测试 bun test；交付前 bun run check-types 与 Biome 通过。
- 禁止写入真实个人数据、密钥、内网地址；扫描只用 fixtures。
- 共享文件单主：根 package.json / bun.lock / turbo.json / packages/ui 非本票范围不得改，确需改先在 CTX-1 评论声明。
- 完工评论须含：变更文件清单、测试输出、接口或 schema 变更点、遗留风险。

## 正文
对应 S05–S07/S11，覆盖 R03/R04/R05/R08。基础依赖 CTX-2；能力申请裁决 S11 另依赖 CTX-5 的 S09/S10。按故事依赖，不与整张 CTX-5 互设循环。

- 注册、固定版本、工具/凭据必需依赖与生产评测；未注册/未评测生产版本拒绝，新版本重验。
- Agent/能力/单元格三段矩阵及四态；工具 Scope 不超过 AgentGrant，扩权需所有者显式确认及版本 diff。
- Keychain 定位符、凭据版本/TTL、轮换/撤销；本机句柄失效不等于上游密钥已撤销；file 仅测试。
- S11 闭合能力申请：所有者批准/编辑/拒绝/过期；Grant 版本、旧 Lease 失效、结果和裁决审计同一事务；重复幂等，失败不放权，重新取包才消费新权限。

DoD：准入、越 Scope、凭据失败/轮换、申请结果与权限效果正反测试；未完成 S11 不关闭本票。真实 Keychain 需 H1，业务外发属于 M2。
