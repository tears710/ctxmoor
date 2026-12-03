# ctxmoor Context OS · 目标架构 v2.0

| 项 | 内容 | 状态 |
| --- | --- | --- |
| 定位 | 多 Agent Context & Capability Control Plane | ✅ 已确认 |
| 基线 | `ow-design-v6.html` 的数据分层、证据与治理思想 | ✅ 已保留 |
| 修订 | 能力控制面、AI Connector Compiler、任务级装配、本体标准契约、分阶段 MVP | ✅ 已新增 |
| 可交互图 | [`architecture.html`](./architecture.html) | ✅ 已配套 |

## 1. 读图约定

| 符号 | 含义 | 状态 |
| --- | --- | --- |
| S0–S4 | 外部数据与能力来源，不表示可信级别 | ✅ 已定义 |
| C0–C4 | 来源接入路径，从通用文件到社区 Recipe | ✅ 已定义 |
| L0 / L1 / L2 | 沿用上游：原样数据 / 规范实体事件 / 查询服务 | ✅ 已保留 |
| G1 / G2 / G3 | 治理等级：模板放行 / 标记 / 人工审批 | ✅ 已改名，避免与 L1 规范层混淆 |
| 实线 | 主数据或控制流 | ✅ 已定义 |
| 虚线 | 授权、审计或结果回流 | ✅ 已定义 |

## 2. 系统域

| 域 | 组件 | 输入 | 输出 | 边界 | 状态 |
| --- | --- | --- | --- | --- | --- |
| Experience | Owner Console、CLI、Agent Adapter | 所有者任务与策略 | 管理、预览、审批、回放 | 不实现 Agent 对话 Runtime | ✅ |
| Source Discovery | 本机扫描、MCP / Skill 导入、OpenAPI / CLI 发现 | 本机配置、文件、描述文档 | SourceCandidate | 只发现元数据，需授权后读取正文 | ✅ |
| Connector Studio | AI Infer、Recipe Generator、Fixture Runner、Drift Repair | SourceCandidate | 签名、可重放 Recipe | AI 不在每次同步热路径 | ✅ |
| Knowledge Plane | C0–C4 接入、L0、L1、词表与本体注册表、SHACL 校验、索引与 Claim、Identity、标准导出 | 来源与 Recipe | 证据、实体、事件、引用、Schema 与 Shape | L0 不可变；L1 / 索引可重建；本体单一注册表，RDF / SHACL 导出为生成物 | ✅ |
| Capability Plane | Skill Registry、MCP Registry、Compatibility & Eval | 本地目录、Git、配置、服务描述 | SkillPack、McpServer、Tool | 未评测不得生产授权 | ✅ |
| Trust Plane | Local Vault、Credential Broker、Grant Graph、Policy | 钥匙串、Scope、TTL、任务 | AgentGrant、短时句柄、决策 | 明文不进入 Agent、页面、日志或包 | ✅ |
| Assembly & Runtime | Task Planner、Context Compiler、Runtime Broker、Agent Gateway | 任务、上下文、能力、授权 | Context Bundle、RuntimeLease、工具结果 | 只放行授权交集 | ✅ |
| Action & Evidence | G1–G3、Action Executor、Audit Ledger、Activation Evidence | Agent 动作与运行轨迹 | 审批、执行、回流、证据 | 高风险不可绕过人工审批 | ✅ |

## 3. 主链路

| # | 链路 | 不变量 | 状态 |
| --- | --- | --- | --- |
| 1 | 发现来源 → AI 推断 → 生成 Recipe → 沙箱 Dry-run → 人工认证 → 签名运行 | AI 产物必须经确定性验证 | ✅ |
| 2 | 文件 / API / 浏览器 → L0 原样 → L1 实体事件 → 词表与约束校验 → L2 索引与证据 | 每个 Claim 可回到 L0；未知 ≠ 缺口 | ✅ |
| 2a | 本体注册表 → JS 校验 + SHACL 导出 → 质量报告 → 导出 TTL / JSON-LD / JSON Schema | 单一 JSON 真源；导出不可手改；双实现一致 | ✅ |
| 3 | Skills / MCP / 本地凭据 → 注册与评测 → Grant Graph | 默认拒绝，授权只能收窄 | ✅ |
| 4 | 任务 → 选 Persona / Scope → 编译知识 + 能力 + 连接 + 句柄 + 策略 → Context Bundle | 最小授权、TTL、引用、可预览 | ✅ |
| 5 | Agent → Gateway → Runtime Broker → MCP 工具 / 数据 | 运行时按 Grant 和 Lease 双重校验 | ✅ |
| 6 | Agent 动作 → G1 / G2 / G3 → Executor → 源系统 → 回流 L1 → Audit | 动作即事件，拒绝也有证据 | ✅ |
| 7 | 加载 / 引用 / 拒绝 / 写回 → Activation Evidence → 质量与授权建议 | 不能只统计存储与调用量 | ✅ |

## 4. 核心对象与授权

| 对象 | 职责 | 关键关系 | 状态 |
| --- | --- | --- | --- |
| SourceRecipe | 声明式采集契约 | 属于 SourceConnection，带版本与 fixtures | ✅ |
| SkillPack | 可版本化能力 | 通过 AgentGrant 授予 Agent | ✅ |
| McpServer / ToolGrant | 服务与工具级能力 | ToolGrant 不超过 AgentGrant | ✅ |
| CredentialBinding | 本机密钥引用 | Broker 按 Grant 兑换短时 Lease | ✅ |
| AgentGrant | Agent × 能力 × 模式 × Scope × TTL | 仅收窄、可撤销、版本化 | ✅ |
| ContextPack | 一次任务的可过期上下文与能力清单 | 引用 Evidence、Skills、Tools、Policy | ✅ |
| RuntimeLease | 一次任务 / 调用的短时运行凭据 | 绑定 Agent、Pack、Grant 集合、TTL | ✅ |
| ActivationEvidence | 实际加载、引用、阻断与写回 | 绑定 Trace、Pack、Grant、Claim | ✅ |
| OntologyTerm | 类型 / 属性 / 链接 / 约束的词条 | 属于 ConceptScheme；被 Shape 约束；导出为 IRI | ✅ |
| ConceptScheme / Concept | 受控词表与概念 | 由 OntologyTerm 引用；页面枚举的唯一来源 | ✅ |
| Shape | 约束的标准表达 | 由 JSON 约束生成 SHACL；带 severity 与 message | ✅ |
| QualityReport | 语法 / 语义 / 语用质量 | 引用 Shape 与 OntologyTerm；驱动门禁 | ✅ |
| OntologyVersion | 本体版本与弃用清单 | 绑定 changelog 与迁移；弃用不删除 | ✅ |

`effective = contextScope ∩ capabilityGrant ∩ toolGrant ∩ credentialScope ∩ actionPolicy`

本体契约：**JSON 注册表是唯一真源；RDF / OWL / SHACL / JSON-LD 是生成式导出；OWL 不进入运行时热路径。**

## 5. 分阶段架构

| 阶段 | 必须具备 | 明确后置 | 退出标准 | 状态 |
| --- | --- | --- | --- | --- |
| M1 · 纳管闭环 | 本机发现、Skills / MCP 注册、凭据句柄、Grant Graph、基础审计、一个 Context Pack | 全量 IM、人格自进化、团队复杂 RBAC、社区市场 | 10 分钟纳管 2 个 Agent；越权必阻断；可回放 | ✅ 当前设计 |
| M2 · 可信装配 | L0 / L1、证据检索、能力挂载、动作审批、C0 / C1 Connector Studio；个人微信与 Cookie 型 OA 只读接入（导出 / 官方接口优先，C2 只读兜底） | 大规模图谱、自动发布 Recipe | 首个来源 ≤ 30 分钟；证据覆盖 100%；两条高风险来源通过 spike | 🟡 下一步 |
| M3 · 生态与团队 | C2 写操作与全量行为捕获、共享策略、SSO、审计导出、签名 Recipe | C3 全量行为捕获、模型训练 | 真实团队试用、授权回收与维护指标达标 | ⚪ 后置 |

## 6. 部署形态

| 方案 | 控制面 | 数据面 | 状态 |
| --- | --- | --- | --- |
| 单机本地版（首版默认） | 本机 daemon 提供 localhost 控制台；云端只做登录与模型推理 | L0 / L1、钥匙串、Grant、Lease 全部本机 | 🟡 待 spike |
| 私有域托管版 | 用户自有 ECS 常驻；控制台经隧道访问 | 数据在用户 ECS；云端不落原文 | 🟡 待 spike |
| 云端多租户 SaaS | 云端 | 云端 | ❌ 非首版 |

`auth.example.com` 只承担身份与会话，不进入数据面；MCP 网关、凭据 broker 与控制台必须可离线启动，断网只降级推理。

