# 开源就绪批次台账 · chore/oss-readiness

| 项 | 内容 |
| --- | --- |
| 分支 | `chore/oss-readiness`（从 main 建，不推远端） |
| 起始 | 2026-12-07 23:48 +0800 |
| 目标窗口 | 至 2026-12-08 08:00 +0800 |
| 范围 | 只做「不需要用户裁决」的开源外壳与工程缺口；产品定位、许可证、身份脱敏等留待裁决 |
| 门禁 | 每次提交前 `bun run verify` 与 `bunx biome ci .` 必须全绿 |

## 并发约束（硬规则）

仓库同时有其他会话在写。开工前先 `git status --porcelain` 记录快照；提交时只暂存本批次自己改过的路径。

- 禁止 `git add -A` / `git add .`
- 禁止全仓 `bun run check`（会重写 vendored 目录与他人在制品）；只对明确路径跑 `biome check --write`
- 禁止改动他人在制品、禁止 push、禁止重写历史、禁止切回 main
- 不新增依赖（`bun.lock` 是共享文件）

## 批次状态

| 批次 | 内容 | 状态 | 证据 |
| --- | --- | --- | --- |
| 1 | CI + 社区健康文件 + Biome 范围收敛 | ✅ 已提交 | `7e9e32e`；verify 506/0；biome ci 0 error / 381 文件 |
| 2 | 重写根 README：去掉 Better-T-Stack 样板，补真实产品说明与 quickstart | ✅ 已提交 | `49eb279`；verify 506/0；biome ci 0 error / 381 文件 |
| 3 | 文档站去 Starlight 脚手架：安装、daemon、MCP 工具、安全模型、概念 | ⚪ 待做 | |
| 4 | 本地一键起栈：compose 补 postgres/auth/daemon/web（保留现有 server） | ⚪ 待做 | |
| 5 | 补未测模块测试：citation-feedback、console-snapshot、im-discovery、claim-extractors | ⚪ 待做 | |
| 6 | backlog 补 status/evidence 字段；修正 design/README.md §6 过期状态 | ⚪ 待做 | |

## 待用户裁决（不自动执行）

| 项 | 为什么不能自动做 |
| --- | --- |
| LICENSE 选择 | 法律后果；首页已写「开源」，选 BUSL/Elastic 需同步改文案 |
| 首页定位文案 | roadmap 与 product-judgement 指向不同主线，需先定一个 |
| 移除硬编码个人域名 | `vercel.json` / `tauri.conf.json` 是在跑的生产配置，改了会断线上与桌面更新 |
| git 历史与公司邮箱 | 涉及职务作品权属，须先确认再在隔离克隆重写 |
| 云 auth 是否改为可选 | 决定陌生人能否 10 分钟上手，属产品边界决策 |
| 遥测默认改为显式同意 | 会改变现有线上数据采集口径 |

## 每批交付要求

变更文件清单、接口/Schema 变化、`verify` 与 `biome ci` 原始输出、遗留风险。未执行的验证项保持「未验证」，不得填通过。