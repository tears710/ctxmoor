## 全局约定
- 先读 design/ow-context-platform/m1-tech-spec.md，按其契约实现；冲突先在票内评论。
- 分支 feature/CTX-<n>-<slug>，不推 main，提交信息带票号。
- 测试 bun test；交付前 bun run check-types 与 Biome 通过。
- 禁止写入真实个人数据、密钥、内网地址；扫描只用 fixtures。
- 共享文件单主：根 package.json / bun.lock / turbo.json / packages/ui 非本票范围不得改，确需改先在 CTX-1 评论声明。
- 完工评论须含：变更文件清单、测试输出、接口或 schema 变更点、遗留风险。

## 正文
对应 S04 / R02；依赖 S02/S03。实现三客户端候选扫描与 scan.start/status/result，不把扫描结果直接变成 Grant。

- Qoder、Claude Code、Codex 适配器使用可注入读取接口；fixtures 仅合成数据。
- 只读元数据，不读 auth.json/token/cookie/正文；disabled 只提示，不自动启用；记录版本和 config_hash 漂移。
- 单客户端超时/拒绝访问不阻塞其他客户端；零候选支持转手动登记所需信息。

DoD：正常、零候选、缺文件、坏 JSON、拒绝访问、部分超时用例及不产生授权证明。真机扫描属于 H1，未授权/未执行时明确未验证。
