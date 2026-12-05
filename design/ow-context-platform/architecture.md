# ctxmoor Context OS · 产品能力闭环架构 v3.0

| 项 | 内容 | 状态 |
| --- | --- | --- |
| 定位 | 多 Agent Context & Capability Control Plane | 沿用 |
| 修订 | 从组件分栏补齐能力、数据、行动、成长四条闭环；统一身份、授权、状态、撤销与证据语义 | 2026-12-05 |
| 交互入口 | [`architecture.html`](./architecture.html)；闭环总览 [`architecture-closure.html`](./architecture-closure.html) | 配套 |
| 实现边界 | M1 已落地共享契约、14 表 SQLite、真实 Better Auth 身份绑定、授权/场景包/Lease/审计服务、Agent/个人令牌 MCP 与控制台接线；隔离接口验证不等于 UI/H1 验收，下述 M2/M3 完整闭环仍是目标 | 必须区分 |
| 评审状态 | 原有产品原则保留；新增模块契约与接口调整待产品、研发、安全评审 | 待人工审核，未实施业务代码 |

## 1. 总判断与读图约定

**先让已有 Agent 在授权内完成一件事，再把来源数据变成可信上下文，最后用结果证据改善下一次任务。**不能用安装数量、包生成成功或页面上的健康分代替实际闭环。

| 符号 | 含义 |
| --- | --- |
| S0–S4 | 外部数据与能力来源，不表示可信级别 |
| C0–C4 | 接入路径，不等于发布阶段；优先文件/导出与标准协议 |
| L0 / L1 / L2 | 原样快照 / 规范实体与事件 / 授权内查询与装配服务 |
| G1 / G2 / G3 | 内部可逆模板放行 / 可回滚系统写入标记 / 外部可见、不可逆或敏感动作人工审批 |
| 实线 | 数据或控制请求；箭头上的条件是执行前置，不是无条件放行 |
| 安全线 | 会话、授权、租约或凭据校验 |
| 虚线 | 异步结果/提案，或明确标注的后续阶段输入 |

图是产品目标架构。节点中的阶段标签说明何时交付，不表示当前已经存在对应服务。新增组件是本机 daemon 内的逻辑职责，首版不拆成微服务，也不引入云端消息队列。

## 2. 系统域与职责边界

| 域 | 组件 | 输入 → 输出 | 不能越过的边界 | 阶段 |
| --- | --- | --- | --- | --- |
| Identity & Experience | Better Auth、Owner Console、CLI、Agent Adapter | 人类会话与任务 → 所有者操作、预览、裁决、接入片段 | 人类必须经 Better Auth；Owner token 只能可选加固，不能替代登录；平台不拥有 Agent 对话 Runtime | M1 |
| Discovery & Registry | 本机 Scanner、Skill/MCP Registry、Compatibility & Eval | 配置元数据与 Manifest → 候选、固定版本、兼容与评测结果 | 发现不等于注册，注册不等于授权；不读取密钥值或聊天正文 | M1 |
| Trust Plane | Grant Graph、Policy Evaluator、Local Vault、Credential Broker | 所有者授权、Scope、TTL → 有效权限和本机代理调用 | 默认拒绝；生产能力必须通过评测；明文不得进入 Agent、包、页面、日志 | M1 |
| Assembly Plane | Context Compiler、Pack Preview、Lease Issuer | taskId、Agent、能力、授权；M2 增加知识切片 → Pack、预览指纹、RuntimeLease | M1 无业务来源也能完成能力包；预览变化后不得沿用旧许可 | M1 |
| Runtime Plane | MCP Gateway、Runtime Broker、Tool Adapter | Agent Key、Pack/Lease、调用参数 → 授权内结果或明确拒绝 | 每次调度前重查有效授权；不能只在生成 Pack 时鉴权 | M1 |
| Action Plane | ActionRequest、Owner Decision、Action Executor | 请求、风险、目标、内容 → 裁决、调度、回执或结果未知 | M1 只执行本机授权类变更；外发与业务系统写入是 M2，不能用审批代替上层授权 | M1/M2 |
| Evidence Plane | Audit Ledger、Activation Evidence、Replay | 请求、裁决、授权版本、结果 → 可回放 trace 与任务指标 | 执行前审计失败不调度；回放不是重执行；引用不等于业务事实 | M1 |
| Knowledge Plane | Source Discovery、Connector Studio、L0、L1、Identity、Claim、L2、Ontology Registry | 已授权来源 → 版本化快照、实体事件、知识与证据切片 | 原始资料和派生知识分开；未知 ≠ 缺口，推断 ≠ 事实；本体标准只作导出契约 | M2 |
| Growth Plane | 失败切片、锚点评测、盲测、Proposal Gate、Version Rollback | 授权内运行证据 → 版本提案、复评与回滚 | 不自动扩大授权、不自动发布 Recipe、不改模型权重 | M3 |

## 3. 四条产品闭环

### 3.1 能力闭环：M1 必须独立成立

`Better Auth 登录 → 扫描候选 → 注册固定版本 → 兼容/安全评测 → 所有者确认授权 diff → 任务包预览 → 激活并签发 Lease → 已有 Agent 受控调用 → 结果/拒绝证据 → 所有者回放与调整`

| 环节 | 用户可见结果 | 闭合条件 |
| --- | --- | --- |
| 发现 | 候选、版本差异、权限风险；零候选可手动注册 | 扫描一个客户端失败不阻塞其他客户端；未经确认不产生 Grant |
| 注册与评测 | 能力版本、依赖、兼容客户端、生产/沙箱资格 | 版本变更重新评测，不沿用旧资格 |
| 授权 | Agent × 能力 × 模式 × 资源范围 × 有效期 diff | 拒绝为默认；缺必需工具或凭据授权时解释阻止项 |
| 装配 | 本次任务、能力清单、有效授权、预算、未挂载项 | 空任务、无可执行授权、失效预览不能激活；不依赖 M2 的微信/CRM 数据 |
| 接入与调用 | 客户端握手、成功调用、至少一次越权拒绝 | 复制片段或生成包不是完成激活；真实调用绑定 traceId |
| 反馈 | 结果、拒绝原因、版本漂移、撤销影响 | 所有者修改产生新版本或撤销；依赖旧版本的 Lease 失效 |

M1 客户端范围沿用 Qoder、Claude Code、Codex。CLI 与控制台是管理入口，已有 Agent 是消费入口，不把第三种入口混成新的聊天产品。

### 3.2 数据闭环：M2 给能力包增加可信知识

`来源候选 → 读取范围与凭据确认 → Recipe 生成 → fixtures/Dry-run → 人工签名发布 → 确定性增量采集 → L0 快照 → L1 实体/事件与身份映射 → Claim/词表/质量报告 → L2 授权内检索 → 场景包引用 → 采纳/冲突证据 → 映射或 Recipe 修复提案`

- Recipe 认证绑定来源、版本、字段映射、Scope、PII 和 fixtures；任一变化使旧认证失效。AI 不在每次同步热路径，也不能从网页正文中获得改授权的指令。
- 本地文件、IM、Cookie 桥接、知识库均是来源类型。先复用来源连接与原始资料入口，不再造一套知识库管理产品。
- 第一份原文进入 L0 前，必须先具备加密写入、授权解密、来源保留期和受控副本范围；没有密钥/授权/保留策略不能落原文，不能采集后再补隐私。
- L0 的单个快照在保留期内不可修改；来源更新产生新快照。按保留期或删除权移除正文时留下删除证据，不承诺永久保留原文。
- L1、身份映射、Claim 与索引可从授权内快照重建；人工事实与推断分开，旧版本的证据引用不被新版本偷换。
- Schema/Shape 质量违例默认报告，不阻断资料保存；未授权读取、凭据泄漏与格式不可解析仍是处理边界。质量报告不能把“尚未接入”解释为业务缺口。
- 证据详情贯穿原始 ID、完整哈希、事件/采集时间、来源版本、处理版本、派生依据、权限与删除状态。引用不可用时显示证据过期，不伪装为有效证明。

**本体契约：JSON 注册表是唯一真源；RDF / OWL / SHACL / JSON-LD 是生成式导出；不引入 OWL 推理或用图数据库替换本机存储。**

### 3.3 行动闭环：请求、批准、执行、成功必须分开

`Agent 请求 → 权限与参数校验 → 风险分级 → 必要的所有者裁决 → 调度前重验 → 本机代理/动作连接器执行 → 外部回执 → 审计与 L1 事件 → 场景包后续查询`

| 分级 | 适用 | 裁决语义 |
| --- | --- | --- |
| G1 | 内部、可逆、模板化操作 | 策略允许后执行并留证 |
| G2 | 已授权、可回滚的业务系统写入 | 执行前标记；是否等待确认由明确策略决定，不等于新增权限 |
| G3 | 外部可见、不可逆或敏感对象 | 每个具体动作人工批准，不批量放行 |

批准绑定 `requestId + agentId + target + payloadHash + scopes + policyVersion + expiresAt`。改正文、目标、Scope 或期限产生新请求；旧批准不再可用。拒绝应给 Agent 可理解的原因；编辑保留草稿并返回预览，而不是把全部操作禁用。

调度使用稳定的幂等键；仅在执行器确认未派发时允许安全重试。外部请求已发出但超时、回执缺失或结果落账失败，状态为 `unknown`，进入核对，不盲目重发。不可逆动作只能提供补偿方案，不能显示为“可回滚”。

M1 的 `action.request` 只接受能力申请等本机管理动作；外部发送或业务系统写入返回 `not_available_in_phase`，不生成无法完成的长期待审批任务。M2 才接入动作执行器和外部回执，并注册 `context.search` / `entity.get` / `timeline.query` / `memory.claim` 四个数据工具。已实现业务动作和反馈类型接通既有 `action.request` / `action.status`；未知类型仍拒绝。必须验证 Agent 取知识包、检索、反馈、申请、批准、执行与回执查询全链路，不能只完成单独服务或页面。

能力申请获批后，由所有者在已评测声明与本机策略上限内显式创建/更新 Grant 版本，而不是让请求者直接越权执行。Grant diff、关联旧 Lease 失效、请求结果与裁决审计在同一 SQLite 事务提交；失败不放权，重复裁决返回原结果。Agent 查询得到新 grantId/version 与 traceId 后重新预览取包；旧 Pack/Lease 不自动扩大权限。

### 3.4 成长闭环：证据产生建议，人工决定发布

`ActivationEvidence + AuditEvent → 按 taskId 去重 → 失败切片与原因 → 锚点评测/盲测 → 版本 diff 与影响预览 → 人工放行 → 新版本受控试用 → 相同用例复评 → 保留或回滚`

- M1 只展示真实激活、拒绝、延迟与漂移；M2 加来源新鲜度、引用可用性与首次采纳；M3 再做人格、词条和 Recipe 改进。
- M2 提供绑定 taskId、Pack revision、引用版本和 Actor 的采纳/冲突反馈生产入口，Agent 经已有动作请求的 `context.feedback` 类型上报，所有者可确认或修正。服务端观测、Agent 自报、用户确认分别记录；自报不是采纳证明，不自动修改 Claim 或提升为事实。反馈/修正追加审计后供评测使用。
- 评测包记录测试集/基线/候选版本、失败样例、安全回退与成本；没有记录不能声称“提升 2.1%”。
- 旧版本、旧证据与裁决保留；回滚不恢复已撤销权限，不重新签发过期许可，不重复执行旧动作。

## 4. 对象、版本与身份分离

| 对象 | 身份/版本锚点 | 关键关系 |
| --- | --- | --- |
| OwnerIdentity | Better Auth user/session、已验证的本机绑定 | 只负责人类管理身份；不等于 Agent Grant |
| AgentClient | agentId、独立 Agent Key 哈希、状态 | 能力消费者；暂停不是结束其进程 |
| SourceConnection / SourceRecipe | sourceId、recipeVersion、认证指纹 | 认证不跨来源或版本复用 |
| RawSnapshot / EvidenceRef | rawId、hash、sourceVersion、保留/删除状态 | Claim 与 Pack 引用固定证据版本 |
| SkillPack / McpServer / Tool | capabilityId、version、评测结果 | 注册、评测、生产授权各自有状态 |
| CredentialBinding | provider、Keychain 定位符、credentialVersion | 明文只由 Broker 在本机短时使用 |
| AgentGrant / ToolGrant | grantId、version、Agent、能力、模式、Scope、TTL | ToolGrant 不超过 AgentGrant；扩权要重新明确授权 |
| ContextPack | taskId、packId、revision、previewFingerprint | 引用能力/授权/证据版本，不是通用永久权限 |
| RuntimeLease | leaseId、Agent、Pack revision、授权/凭据版本、到期时间 | 不可转移，失效后不能因界面显示 active 而放行 |
| ActionRequest / Decision | requestId、payloadHash、policyVersion、decisionId、expiresAt | 决策批准的是具体请求，不是任意后续操作 |
| AuditEvent / ActivationEvidence | eventId、traceId、taskId、requestId、结果 | 追加写；指标从证据计算，不信页面自报 |
| OntologyTerm / Shape / QualityReport / OntologyVersion | 注册表版本、概念 IRI、质量报告与弃用清单 | 标准导出为生成物，弃用不偷换历史含义 |

## 5. 有效授权：范围交集 + 决策谓词

不能把 Pack ID、Grant ID、凭据句柄或 G3 标签直接做集合交集。授权先规范为资源、动作、时间范围，再执行策略判定：

```text
candidateScope = packScope ∩ capabilityScope ∩ requiredToolScope ∩ requiredCredentialScope
allowed = identityValid ∧ agentActive ∧ versionsValid ∧ leaseValid
          ∧ candidateScopeContains(request) ∧ policyAllows(request)
          ∧ approvalValidIfRequired(request)
```

| 条件 | 规则 |
| --- | --- |
| 人类操作 | 服务端验证 Better Auth 会话及本机所有者绑定；不信前端传入的 userId |
| Agent 操作 | MCP Gateway 验证独立 Agent Key；不接受浏览器会话代替 Agent 授权 |
| Scope | 资源/实体/来源/工具、动作集合、时间范围分别取交集；空交集拒绝 |
| 工具/凭据依赖 | 声明为不需要则不参与约束；声明需要但缺授权则拒绝，不能把缺失当全权限 |
| 模式 | allow 仍受声明约束；readonly 只读；draft 只生成草稿或发起请求，不直接外发；deny 不可调用 |
| TTL | Lease 到期不得晚于 Pack、所有依赖 Grant/凭据/批准的最早到期时间 |
| 评测与版本 | 未评测生产版本、撤销/弃用依赖、失效预览都拒绝；需要重新预览或授权 |
| 策略与审批 | 策略是判定谓词；人工批准也不能越过资源、工具或凭据授权 |

启动鉴权与消费鉴权分开：协议初始化/工具元数据用 Agent Key；能力申请仍需平台申请行为的允许策略，但不要求已有目标消费 Grant 或 Lease，否则无法申请权限。`context.pack` 先校验已授权的平台取包工具与当前任务范围，再签发许可，不要求先带 Lease。消费调用同时携带 Agent Key 和工具参数中的 `leaseToken`，网关核对其绑定；状态查询仅返回本 Agent 请求的最小状态。原 Lease token 不写日志或审计。

错误必须指出是未注册、未评测、无 Grant、越 Scope、过期、暂停、缺凭据、待审批、版本变化、阶段未提供或审计不可用。不能只返回“调用失败”。

## 6. 生命周期与恢复路径

| 对象 | 主状态 | 恢复/终止路径 |
| --- | --- | --- |
| 扫描/注册 | idle → scanning → candidates → registered → evaluated | 零候选手动注册；部分失败重试指定客户端；新版本重新评测 |
| Pack | draft → preview → active → expired / revoked | 修改输入回 draft；重新预览激活是新 revision；撤销不可恢复旧 Lease |
| Lease | issued → active → expired / revoked | 依赖变化失效；授权仍有效时重签，不复活旧 token |
| 动作 | requested → awaiting_approval / ready → executing → succeeded / failed / unknown | editing 保留草稿并新建请求；rejected / expired / revoked 不执行；unknown 核对后补回执 |
| Recipe | candidate → validated → certified → published → degraded / retired | 失败单源隔离；漂移生成新版本提案；发布前重验 |
| 成长提案 | proposed → evaluated → approved → trial → accepted / rolled_back | 失败保留基线；回滚后重跑相同用例，不扩大权限 |

### 6.1 撤销、暂停与轮换的影响

| 操作 | 立即阻止 | 不承诺的事 |
| --- | --- | --- |
| 暂停 Agent | 该 Agent 后续调度与新 Lease | 不停止外部 Agent 进程，不追回已返回内容 |
| 吊销 Agent Key | 旧 Key 与该 Agent 的关联 Lease | 恢复按钮不能使旧 Key 复活 |
| 撤销 Grant/Pack | 引用该依赖的 Lease 与后续调用 | 不撤销其他 Agent 无关授权；共享 Pack 撤销要明确全体影响 |
| 轮换本机句柄 | 旧凭据版本及关联 Lease | 不等于供应商密钥已撤销，须展示两种轮换状态 |
| 上游密钥泄漏/401 | 隔离受影响能力与 Lease，提示上游撤销/重新授权 | 不自动反复重试，不把外部故障归为本机轮换成功 |
| 已派发外部动作 | 尽力取消，记录当前阶段与回执 | 不保证立即终止不可取消操作；结果未知不得伪报成功 |

## 7. 证据闭环与留存

执行前记录请求、有效授权/策略版本、裁决和调度意图；记录失败时不派发。执行后记录真实回执、失败或未知结果。外部副作用和本地数据库不能假装是一个可回滚事务。

审计只保存脱敏摘要、哈希、引用、版本与回执；原文单独受来源权限和加密保留期控制。L0 默认 90 天、敏感来源 30 天，审计默认 180 天；删除时清理派生数据和可恢复副本并留下不含原文的删除事件。证据已删除但审计仍存在时，只能验证历史记录，不能重新展示原文。

回放按 traceId 还原当时的 Pack、Grant、Lease、策略、证据状态与结果；它不兑换凭据、不访问外部写接口、不重新执行动作。导出与分享同样要经过所有者会话、Scope、脱敏和留痕。

## 8. 部署、身份与离线边界

| 位置 | 内容 | 边界 |
| --- | --- | --- |
| 云端身份 | 现有 Better Auth、会话与可用登录提供商 | 不承载 ctxmoor 原文、Keychain、Grant、Lease；现有通用支付/分析不作为产品数据面 |
| 本机控制面 | Owner Console、CLI、daemon 控制接口 | Better Auth 人类登录不可被 localhost 或 Owner 口令绕过；Owner token 仅可选加固 |
| 本机数据/执行面 | SQLite、Registry、Policy、Broker、MCP Gateway、Audit；M2 增加来源/知识 | 仅回环监听；授权内访问；测试用假凭据 |
| 已有 Agent | Qoder / Claude Code / Codex | 拥有自己的对话 Runtime；仅持 Agent Key、任务 Lease 与脱敏结果 |
| 外部来源/推理 | 授权来源、区域化推理供应商 | 只发送任务必需的授权片段；条款复核前不承诺供应商零留存 |

人类管理入口采用同源边界：本机控制台的 `/api/auth/*` 只代理 Better Auth 登录与会话，`/trpc/*` 进入 daemon 的所有者守卫。守卫服务端验证会话后取 userId，再匹配本机已绑定所有者；会话验证只转发必要认证信息，不转发业务正文、工具参数或凭据。开发时由 Web 同源代理连接 daemon，不能假设跨 hostname 的 Cookie 会自动传给 `127.0.0.1`。写请求校验允许的 Origin 与 CSRF 防护；Agent Key 不可访问控制接口。

首次本机绑定需已验证的 Better Auth 会话及本机交互确认，不能自动把任意第一个登录用户变成所有者；后续更换所有者需显式确认和关联授权回收。绑定元数据由 daemon 持久保存，控制端提交的 userId 不是可信依据。该绑定协议为新增待安全评审契约，未实施接口。

**离线启动 ≠ 离线免登录。**M1 选择无法验证人类会话即拒绝管理写操作，不引入 Owner 口令或自造离线登录。daemon 可启动；已有 Agent 仅在本机 Key、Lease、授权和依赖仍有效时调用。首次登录与重新绑定需在线；未来离线会话证明、撤销时效与寿命另行安全评审，不属于 M1 可用性承诺。

私有域托管后置，必须另行解决远程入口、会话绑定、凭据驻留与多用户隔离；首版不复用云端 `apps/server` 作为本机数据面，不做多租户 SaaS。

## 9. 分期与页面能力映射

| 阶段 | 完整闭环 | 页面承载 | 明确后置 |
| --- | --- | --- | --- |
| M1 纳管 | 扫描、版本评测、显式 Grant、能力包、Lease、受控调用、拒绝、撤销、回放、能力申请裁决 | 首次激活、驾驶舱、Agent 接入、能力与权限（含能力申请队列）、场景包、基础审计，6 屏 | 业务来源、原文知识、业务外发、身份归一、人格评测 |
| M2 可信装配 | 来源授权、Recipe、L0/L1、证据、身份/Claim、知识包、动作审批与回执 | 接入与数据、来源纳管、本体/原始资料详情、身份归一、编译词条、完整审批与审计 | 自动修复发布、大规模图谱、团队复杂 RBAC |
| M3 成长/团队 | 评测提案、受控试用、回滚；另行评审团队身份/策略/审计隔离 | 人格与评测、团队治理与版本管理 | 模型训练、未明确授权的全量行为捕获 |

原型有屏不代表本阶段实现。M1 页面不能把 M2 样例来源、9 个工具或人格分数标成真实可用；首包只需完成一次明确受控的能力任务。

## 10. 架构取舍与待评审决策

| 决策 | 选择与理由 | 代价/重新评估条件 |
| --- | --- | --- |
| 本机单体 | 逻辑域分清、进程不拆分；SQLite + Keychain，先跑 10 分钟闭环 | 多所有者或远程并发出现后再评估服务边界 |
| 登录与运行权限分开 | Better Auth 管人，Agent Key/Grant/Lease 管消费；减少登录身份误当权限 | 离线人类会话证明需安全评审；无可信证明不降级绕过 |
| 预览与许可绑定版本 | 输入、版本与授权变化使旧预览/Lease 失效，避免“看到一份、执行另一份” | 多一次预览；并发更新时要明确提示重试 |
| 审计失败分阶段处理 | 调度前 fail closed；调度后未知结果进入核对，避免重复副作用 | 需要可核对回执与 unknown 状态，而不是简单全局重试 |
| 标准导出而非推理运行时 | JSON 为真源，质量告警不偷换事实，不引入 OWL/图数据库复杂度 | 只有明确互操作需求才新增导出协议 |
| 数据/成长后置 | M1 能力任务不依赖业务来源；M2 补知识与动作，M3 再优化 | 不在 M1 承诺客户 360、成熟人格或完整外发 |

待安全评审：Better Auth 会话到本机所有者绑定的验证契约；离线验证/撤销寿命；批准有效期与敏感动作规则；供应商密钥撤销与审计导出策略。本文提出的是设计约束，不授权直接修改线上权限或配置。

## 11. 闭环验收清单

| # | 必须证明 | 阶段 |
| --- | --- | --- |
| A1 | 未登录人类不能通过 localhost 或 Owner token 管理；Agent Key 不能访问所有者控制接口 | M1 |
| A2 | 无业务来源也能扫描、评测、授权两类 Agent，生成能力包并真实调用 | M1 |
| A3 | 空任务、未评测能力、缺必需授权、越资源/时间范围、过期和暂停均有明确拒绝证据 | M1 |
| A4 | 预览后修改任务/TTL/依赖版本使旧预览失效；Lease 不晚于任一依赖到期时间 | M1 |
| A5 | 临时能力请求可批准/编辑/拒绝/过期；未裁决不放权，批准不越上层 Scope | M1 |
| A6 | 撤销、暂停、吊销 Key、轮换句柄后旧 Lease 不可调度；不误伤其他 Agent | M1 |
| A7 | 调度前审计失败不执行；实际调用、拒绝与撤销能在同一 trace 回放；不凭复制计激活 | M1 |
| A8 | 换来源/Recipe 版本需重验；单源失败可恢复；快照更新不覆盖历史证据 | M2 |
| A9 | 修改外发内容必须重新批准；无回执不显示成功；超时未知不盲目重发 | M2 |
| A10 | 原文到期删除后派生数据清理、审计可解释；导出无密钥/未授权原文；回放零外部副作用 | M2 |
| A11 | 成长提案有基线、测试集、失败切片与影响 diff；回滚复评且权限不扩大 | M3 |

产品验收以实际证据和状态转换为准；视觉检查只验证图能读、节点能选，不等于业务实现验收。

## 12. 产品能力闭环待办

待补能力已按 R01–R22 编号，分解为 44 个独立执行故事，见 [`m1-dispatch.md`](./m1-dispatch.md) 与 [`product-backlog.json`](./product-backlog.json)。M1 24 个故事闭合身份、Agent 管理、能力、许可、申请裁决、真实调用与回放；M2 18 个故事补采集前隐私、来源/快照/本体/身份/Claim/检索、知识包、引用反馈、四个数据工具与业务动作接线、外部行动及导出；M3 2 个故事补评测与一个配置资产的受控发布/回滚。

每项能力对应输入、授权、实际结果、异常恢复与验收，A1–A11 已关联执行故事。CTX-1–CTX-9 仅沿用为协作容器，依赖以 S 故事为准，避免注册/裁决与包/审计之间形成整票循环。

状态为待人工审核、未实施；H0 身份与安全契约、H1 真机/敏感操作、H2 来源与条款、H3 成长发布是明确门禁。设计或 mock 完成不能关闭能力，当前清单不表示远程工单已创建或产品已验收。
