## 全局约定
- 先读 design/ow-context-platform/m1-tech-spec.md，按其契约实现；冲突先在票内评论。
- 分支 feature/CTX-<n>-<slug>，不推 main，提交信息带票号。
- 测试 bun test；交付前 bun run check-types 与 Biome 通过。
- 禁止写入真实个人数据、密钥、内网地址；扫描只用 fixtures。
- 共享文件单主：根 package.json / bun.lock / turbo.json / packages/ui 非本票范围不得改，确需改先在 CTX-1 评论声明。
- 完工评论须含：变更文件清单、测试输出、接口或 schema 变更点、遗留风险。

## 正文
对应 S23 / R12；依赖 CTX-8 的 S22。按架构 A1–A7 核对四层测试和发布门禁。

- 运行单元/集成/E2E/类型与静态红线检查，验证不泄漏密钥、不开放远程监听、不自动写 Agent 配置。
- 验收报告关联 R01–R12/S01–S23/S12A/A1–A7 的原始输出，分别标自动通过、未验证、阻塞与遗留风险。
- H1 真机验证：真实三客户端扫描、Keychain、MCP 握手及登录到首调计时，必须所有者授权，不把 fixtures 当真机。
- H0 安全契约未确认、真机未执行或 UI 未实测，发布状态保持待验收；图形校验不是业务验收。

当前状态：自动接口与服务测试已有结果；已修复暂停后批准放权、Skill 精确凭据依赖漏绑，并验证 Credential-only 与独立 MCP/凭据依赖的撤销、版本、Scope 和 TTL。浏览器只读验证已确认未登录回跳与 OAuth 启用名单，原生视口未就绪，尚未执行完整交互；H1 真机、Keychain、正式 OAuth、签名/公证与发布均未验收。

自动验证：`bun run verify` 693 测试通过、0 失败，9 个类型检查任务通过；版本与迁移检查通过。真实框架隔离 smoke 12 步、433 项检查通过。静态错误为 0，仍保留非错误级警告。

证据：[`m1-acceptance.json`](./m1-acceptance.json)、[`m1-verify.txt`](./m1-verify.txt)、[`m1-smoke.json`](./m1-smoke.json)、[`m1-static.txt`](./m1-static.txt)、[`m1-bundle-probe.json`](./m1-bundle-probe.json)。构建产物使用内存库启动，health 200、匿名管理 401，已关闭测试服务。

DoD：提供可复现报告和证据位置，未附原始输出不得通过；本地底稿不代替远程工单真实状态。
