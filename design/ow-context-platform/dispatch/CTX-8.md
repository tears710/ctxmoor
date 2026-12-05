## 全局约定
- 先读 design/ow-context-platform/m1-tech-spec.md，按其契约实现；冲突先在票内评论。
- 分支 feature/CTX-<n>-<slug>，不推 main，提交信息带票号。
- 测试 bun test；交付前 bun run check-types 与 Biome 通过。
- 禁止写入真实个人数据、密钥、内网地址；扫描只用 fixtures。
- 共享文件单主：根 package.json / bun.lock / turbo.json / packages/ui 非本票范围不得改，确需改先在 CTX-1 评论声明。
- 完工评论须含：变更文件清单、测试输出、接口或 schema 变更点、遗留风险。

## 正文
对应 S22 / R12；依赖 S14–S21 的真实接线与前置服务，原容器依赖 CTX-3/6/7。

- 六主屏使用真实 tRPC，待裁决与 Grant 生效事务、版本变化和回收必须端到端串联。
- 已提供 `apps/daemon/test/m1-smoke.ts` 与测试包装：真实 Better Auth 内存身份、HTTP 与 MCP SDK 的 12 步隔离链，覆盖登录绑定、无来源首包、五工具、能力申请、越权拒绝、暂停/吊销/轮换/过期、个人令牌退出和只读回放。
- 验证改任务后旧预览不可用、批准后旧许可不扩权、事务失败不放权、调度前审计失败不执行。
- 更新可复现启动说明，登录与激活耗时分段记录；复制或 mock 成功不产生真实激活。

从仓库根目录独立复现（使用 4343/4344，已有监听器占用即拒绝，不停止别人的进程）：

```sh
bun --no-env-file --no-install apps/daemon/test/m1-smoke.ts
bun --no-env-file --no-install test apps/daemon/test/m1-smoke.test.ts
```

浏览器验收使用 `test/browser-fixture.ts` 启动真实 Better Auth 内存身份、空的 daemon 数据和合成扫描配置；另在 `apps/web` 启动 Vite 4345，显式传入 `VITE_SERVER_URL=http://127.0.0.1:4344`、`VITE_CTXMOOR_DAEMON_URL=http://127.0.0.1:4344`、`VITE_AUTH_URL=http://127.0.0.1:4343`。不能与独立 smoke 同时占用 fixture 端口。

M1 的实际 MCP 取包记 `call` 与 `load` 证据，不宣称 Skill/业务工具执行。Lease 消费验证由服务测试覆盖，HTTP smoke 仅验证实际发行、回收状态和失效凭据拒绝。正式业务外发仍明确 `not_available_in_phase`。

DoD：临时库/假保险箱集成原始输出与浏览器正常/空/错/中断证据；真机项留 H1 未执行，不把自动全绿写成产品全部验收。
