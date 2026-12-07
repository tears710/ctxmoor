# ctxmoor Context OS · 设计交付索引

| 项 | 内容 | 状态 |
| --- | --- | --- |
| 版本 | v2.2 · 架构 v3.0：能力、数据、行动、成长四闭环与身份/授权/状态契约；原型仍为 v7.1 | 🟡 架构补充待评审 |
| 日期 | 2026-12-05 | ✅ 当前 |
| 范围 | 总判断、需求 Brief、目标架构、玻璃拟态设计规范、设计 Token、12 主屏可交互原型、视觉截图 | ✅ 已覆盖 |
| 定位 | 设计基线与评审材料；M1 后端与控制台 context 页面已接真实 daemon tRPC / MCP（`console.snapshot` 默认 live，mock 仅 `?mock=` 显式开关），隔离接口测试已有证据 | UI/H1 与发布待验收 |
| 品牌 | 已重命名为 `ctxmoor`（原 `open/workbench` 技术标识）；`Aptor` 因已有同类 AI 自动化官网而暂停采用，详见总判断 | ✅ 已确定 |
| 证据状态 | 原型闭环可演示；来源接入与 10 分钟激活已验证（2026-12-03），20 人访谈与付费意愿仍待补，见 Brief §1.4 | 🟡 部分已验证 |

---

## 1. 交付物

| 交付物 | 路径 | 内容 | 状态 |
| --- | --- | --- | --- |
| 总判断 | [`product-judgement.md`](./product-judgement.md) | 竞争扫描、四层上下文、产品边界、AI 原生采集、商业化与验证命题 | ✅ 已完成 |
| 目标架构 | [`architecture.md`](./architecture.md) · [`architecture.html`](./architecture.html) | v3.0：九个逻辑域、四条闭环、版本化对象与授权、请求/裁决/回执、撤销与留存、分期、11 项验收；保留原 20 节点系统域图 | 🟡 新增契约待评审 |
| 闭环交互总览 | [`architecture-closure.html`](./architecture-closure.html) | 15 个聚合节点，显式连接授权、运行时校验、凭据边界、裁决、结果与人工反馈；目标设计，不表示已实现 | ✅ 图形校验通过 |
| 能力闭环待办 | [`m1-dispatch.md`](./m1-dispatch.md) · [`product-backlog.json`](./product-backlog.json) | 22 项能力、45 个执行故事、分期/依赖、H0–H3 门禁、A1–A11 验收覆盖；每个故事带 `status`/`evidence`（2026-12-07 核对代码）：39 implemented、4 partial（S11/S23/S28/S34）、2 not_started（S25/S26 声明式 SourceRecipe）。全仓 566 测试通过 / 0 失败（54 文件）；H1 真机与发布签字待关闭 | 部分 UI 已实测，H1 验收待关闭 |
| 需求 Brief | [`requirements-brief.md`](./requirements-brief.md) | 背景、调研证据等级、定位、部署边界、8 条旅程、11 个业务域 FR + 系统非功能、数据模型、接口、治理、指标、里程碑、风险 | ✅ 已完成 |
| 设计规范 | [`design-spec.md`](./design-spec.md) | 玻璃层级、色彩、字体、间距、布局、组件、动效、无障碍、实现映射 | ✅ 已完成 |
| 设计 Token | [`tokens.css`](./tokens.css) | 与 `packages/ui/src/styles/globals.css` 对齐的变量与玻璃类 | ✅ 已完成 |
| 本体标准对齐 | [`ontology-standards.md`](./ontology-standards.md) | OWL / SHACL / SKOS / PROV / ISO 系列调研、差距、决策、目标模型与分期 | ✅ 已增补 |
| S24A 隐私快照设计 | [`s24a-privacy-snapshot-design.md`](./s24a-privacy-snapshot-design.md) | 加密、密钥定位符、留存策略、不可变 RawSnapshot、指针迁移与删除协调设计 | ✅ 已实施：AEAD 落库、source_snapshots 版本、delete/purge（2026-12-07） |
| 知识库适配器 | [`knowledge-base-adapters.md`](./knowledge-base-adapters.md) | Obsidian / ima / 钉钉 / 飞书 / QMind / 百炼六类 provider 的统一接入、就绪检测与加密落库 | ✅ 已实现；Obsidian 端到端实测，其余待登录或凭据 |
| 动作执行闭环 | [`action-execution.md`](./action-execution.md) | 审批→执行→回执状态机、幂等、unknown 终态、file.write 沙箱、webhook SSRF 防护、MCP/UI 接线 | ✅ 已实现；G3 批准执行实测 |
| 脱敏导出与分享 | [`export-sharing.md`](./export-sharing.md) | 来源/记忆包 preview-only 导出、SHA-256 完整性、分享脱敏与审计 | ✅ 已实现；浏览器实测 |
| 远端可达性 | [`remote-access.md`](./remote-access.md) | 隧道 + 个人令牌远程模式、CORS 授权头、无 Cookie 鉴权 | ✅ 已实现；浏览器实测 |
| 任务包质量评测 | [`pack-evaluation.md`](./pack-evaluation.md) | 可复算指标、判定、基线回归、结果落库与分发门禁 | ✅ 已实现；blocked 版本 MCP 读取被阻断 |
| 引用反馈 | [`citation-feedback.md`](./citation-feedback.md) | Agent 自报引用结果、Owner 确认/质疑、反馈计入评测 | ✅ 已实现 |
| 人格版本 | [`persona-versions.md`](./persona-versions.md) | 人格配置提案、试用、接受、拒绝、回滚与版本历史 | ✅ 已实现；浏览器实测 |
| 可交互原型 | [`prototype/index.html`](./prototype/index.html) | 单文件 12 主屏原型，深色 / 浅色、移动端降级、命令面板与交互脚本 | ✅ 已完成 |
| 视觉截图 | [`prototype/screens/`](./prototype/screens/) · [`architecture-screens/`](./architecture-screens/) | 原型 14 张截图保留；architecture-screens 为旧版架构参考，不作为 v3.0 新图验收依据 | 历史参考 |
| 交付索引 | `README.md` | 本文件 | ✅ 已完成 |

---

## 2. 页面清单

| # | 页面 | 打开参数 | 核心内容 | 截图 | 状态 |
| --- | --- | --- | --- | --- | --- |
| 1 | 驾驶舱 | `?screen=cockpit` | 待裁决、上下文健康、场景包使用、Agent 动态 | [`01-cockpit.png`](./prototype/screens/01-cockpit.png) | ✅ 已完成 |
| 2 | 首次激活 | `?screen=onboarding` | 4 步扫描、最小授权 diff、首个场景包与 MCP 调用 | [`02-onboarding.png`](./prototype/screens/02-onboarding.png) | ✅ 已完成 |
| 3 | 接入与数据 | `?screen=connect` | L6 来源、L0 快照、新鲜度、降级与重连 | [`03-connect.png`](./prototype/screens/03-connect.png) | ✅ 已完成 |
| 4 | 来源纳管 | `?screen=sources` | 候选发现、AI 推断、Recipe 生命周期、fixtures 与漂移修复 | [`04-sources.png`](./prototype/screens/04-sources.png) | ✅ 已完成 |
| 5 | 场景包 | `?screen=packs` | 知识与能力装配、来源选择、token 预算联动、有效授权 | [`05-packs.png`](./prototype/screens/05-packs.png) | ✅ 已完成 |
| 6 | Agent 接入 | `?screen=agents` | 本机能力发现、版本漂移、MCP 凭据、调用量与暂停 | [`06-agents.png`](./prototype/screens/06-agents.png) | ✅ 已完成 |
| 7 | 身份归一 | `?screen=identity` | 跨源身份图谱、置信度、合并与拆分 | [`07-identity.png`](./prototype/screens/07-identity.png) | ✅ 已完成 |
| 8 | 编译词条 | `?screen=memory` | claim、L0 证据链、词表、蒸馏状态 | [`08-memory.png`](./prototype/screens/08-memory.png) | ✅ 已完成 |
| 9 | 审批中心 | `?screen=governance` | G1 / G2 / G3 治理、风险分层、批准 / 拒绝 / 批量处理 | [`09-governance.png`](./prototype/screens/09-governance.png) | ✅ 已完成 |
| 10 | 审计回放 | `?screen=audit` | 调用时间线、Pack 与 Grant 快照、证据回放、导出 | [`10-audit.png`](./prototype/screens/10-audit.png) | ✅ 已完成 |
| 11 | 人格与评测 | `?screen=persona` | 人格档案、锚点盲测、提案门、版本回滚 | [`11-persona.png`](./prototype/screens/11-persona.png) | ✅ 已完成 |
| 12 | 能力与权限 | `?screen=capabilities` | Skills / MCP / 凭据注册、Agent 授权矩阵、轮换与调用审计 | [`12-capabilities.png`](./prototype/screens/12-capabilities.png) | ✅ 已完成 |
| 13 | 浅色驾驶舱 | `?screen=cockpit&theme=light` | 浅色玻璃与对比度验证 | [`13-cockpit-light.png`](./prototype/screens/13-cockpit-light.png) | ✅ 已完成 |
| 14 | 移动端驾驶舱 | 390 × 844 视口 | 侧栏收纳、单列卡片、表格降级 | [`14-mobile-cockpit.png`](./prototype/screens/14-mobile-cockpit.png) | ✅ 已完成 |

---

## 3. 打开方式

| 操作 | 命令 / 方式 | 说明 | 状态 |
| --- | --- | --- | --- |
| 直接打开 | `open design/ow-context-platform/prototype/index.html` | 无构建、无依赖，浏览器直接运行 | ✅ 可用 |
| 指定页面 | `prototype/index.html?screen=onboarding` | 将 `onboarding` 换成任一页面参数 | ✅ 可用 |
| 浅色主题 | `prototype/index.html?theme=light` | 也可点击右上角主题按钮切换 | ✅ 可用 |
| 目标架构 | `open design/ow-context-platform/architecture.html` | 点击节点查看职责；可切换深浅主题 | ✅ 可用 |
| 命令面板 | `⌘K` / `Ctrl+K` | 输入页面名过滤，方向键选择，回车跳转 | ✅ 可用 |
| 主题记忆 | 点击主题按钮 | 写入 `localStorage`，刷新后保持 | ✅ 可用 |
| 字体加载 | 联网加载 Google Fonts | 离线回落系统字体，布局不受影响 | ⚠️ 需联网 |

---

## 4. 视觉预览

| 驾驶舱（深色） | 首次激活 | 审批中心 | 状态 |
| --- | --- | --- | --- |
| <img src="./prototype/screens/01-cockpit.png" width="360" alt="驾驶舱深色" /> | <img src="./prototype/screens/02-onboarding.png" width="360" alt="首次激活" /> | <img src="./prototype/screens/09-governance.png" width="360" alt="审批中心" /> | ✅ 已完成 |

| 来源纳管 | 能力与权限 | 移动端驾驶舱 | 状态 |
| --- | --- | --- | --- |
| <img src="./prototype/screens/04-sources.png" width="360" alt="AI 来源纳管" /> | <img src="./prototype/screens/12-capabilities.png" width="360" alt="能力与权限" /> | <img src="./prototype/screens/14-mobile-cockpit.png" width="240" alt="移动端驾驶舱" /> | ✅ 已完成 |

---

## 5. 设计基线摘要

| 维度 | 决策 | 状态 |
| --- | --- | --- |
| 主题 | 深色优先，浅色完整可用；沿用项目现有 `:root` / `.dark` 变量 | ✅ 已对齐 |
| 玻璃层级 | Nav 24px → Panel 22px → Row 14px → Inner Well，最多 4 级、嵌套不超过 2 层 | ✅ 已定义 |
| 强调色 | 主紫 + 青；绿 = 健康、琥珀 = 标记、玫红 = 风险；一屏最多 2 个强调色 | ✅ 已定义 |
| 字体 | Space Grotesk 标题、DM Sans 正文、JetBrains Mono 哈希 / ID / token、PingFang SC 中文回落 | ✅ 已定义 |
| 布局 | 左侧导航 + 主内容 + 右侧治理纵栏；12 列栅格，桌面优先 | ✅ 已定义 |
| 组件映射 | 复用 `glass-panel` / `glass-card` / `glass-row` / `glass-nav` 与 shadcn 按钮 | ✅ 已映射 |
| 能力纳管 | Skills / MCP / 凭据同账本；默认拒绝、三层收窄、凭据句柄化 | ✅ 已定义 |
| AI 来源纳管 | C0 文件 / C1 标准协议优先；AI 生成 Recipe、fixtures 验证、确定性运行、漂移只提案 | ✅ 已定义 |
| 有效授权 | Context Scope ∩ Capability Grant ∩ Tool Grant ∩ Credential Scope ∩ Action Policy | ✅ 已定义 |
| 占位数据 | 林哲、张伟、云启科技等均为虚构示例，不对应真实个人或组织 | ⚠️ 需注意 |
| 数据接入 | 原型不含真实 tRPC、MCP、数据库调用；交互为前端演示状态 | 🟡 待实现 |

---

## 6. 下一步

| 步骤 | 内容 | 前置条件 | 状态 |
| --- | --- | --- | --- |
| 1 | 评审需求 Brief 与设计规范（平台范围、个人微信 / OA、L0 保留期与推理供应商已于 2026-12-03 拍板，见 Brief §14） | 产品 / 设计 / 安全 / 法务 | 🟡 待评审 |
| 2 | 5 名设计伙伴完成 10 分钟激活计时；继续补 20 名目标用户访谈 | Brief §1.4 验证计划 | 🟡 计时已完成 |
| 3 | 先验证 M1 本机纳管闭环：2 个 Agent、版本 / 凭据风险、授权阻断与回放 | 评审通过 | 🟡 自动化已验证（[`dispatch/m1-smoke.json`](./dispatch/m1-smoke.json) 12 步全 pass、433 checks / 0 fail），真机 H1 未执行 |
| 4 | 再落地首次激活、驾驶舱、能力与权限、审批中心、场景包与 C0 / C1 来源纳管 | M1 路径与组件骨架 | 🟡 页面与 C0 已落地；C1 标准协议 Recipe（S25/S26）未开工 |
| 5 | 接入真实 tRPC / MCP 数据、凭据保险箱与授权校验 | 后端接口就绪 | ✅ 已完成（`console.snapshot` 默认 live；真机 Keychain 属 H1，未执行） |
| 6 | 按规范第 10 节完成键盘焦点与对比度验证 | 页面可运行 | ⚪ 待启动（dispatch/ 下无对比度或键盘焦点证据） |
