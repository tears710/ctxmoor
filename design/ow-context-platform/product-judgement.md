# ctxmoor Context OS · 总判断与产品决策

| 项 | 内容 | 状态 |
| --- | --- | --- |
| 版本 | v1.3 · 竞争扫描、价值定位、AI 原生采集、商业化、命名复核与调研台账 | ✅ 已记录 |
| 日期 | 2026-12-03 | ✅ 当前 |
| 适用范围 | 本项目的新定位与后续设计；不回溯约束用户既有项目 | ✅ 已明确 |
| 证据口径 | GitHub API 与 README 快照为 2026-12-02；Aptor / Pollen 官网、YC 与法律页复核为 2026-12-03 | ⚠️ 需注意 |

## 1. 核心判断

| 判断 | 决策 | 对设计的影响 | 状态 |
| --- | --- | --- | --- |
| 上下文不止知识 | 统一纳管知识、能力、连接、权限 | Context Pack 从知识包升级为任务级 Context Bundle | ✅ 已采纳 |
| 单点赛道已有人做 | 不以“又一个记忆库 / Skills 管理器”切入 | 首页直接呈现能力漂移、授权风险与调用证据 | ✅ 已采纳 |
| 四层统一纳管仍有差异化空间 | 定位多 Agent Context & Capability Control Plane | 不拥有 Agent Runtime，不替代 Claude Code / Codex / Cursor | ✅ 已采纳 |
| 单 Agent 用户原生能力已够用 | 不教育轻度用户，不追求通用个人知识管理 | 先服务多 Agent 开发者、AI 顾问与小型 AI 团队 | ✅ 已采纳 |
| 连接器是成本中心 | AI 生成声明式 Recipe，运行时确定性执行 | 新增“来源纳管”，以接入与修复时长衡量 | ✅ 已采纳 |
| 授权关系构成护城河 | 建立 Grant Graph 与 Activation Evidence | 每次加载、调用、拒绝、写回形成同一事件链 | ✅ 已采纳 |

### 一句话定位

**ctxmoor 是本地优先的多 Agent 上下文与能力控制面：统一纳管知识、Skills、MCP 与本地凭据，按任务最小装配，让每次使用可授权、可拒绝、可回放。**

### 命名复核：暂不以 Aptor 对外发布

| 核验项 | 事实 | 对本项目的结论 | 状态 |
| --- | --- | --- | --- |
| 官网 | [aptor.com](https://aptor.com/) 已上线“Aptor — Automate business outcomes”，产品描述为跨工具执行重复性工作、连接上下文、人工审批与来源检查 | 与本项目的上下文、连接、动作治理形成直接品牌联想 | ⚠️ 不建议裸用 |
| 公司关系 | Aptor 官网登录、预约与联系入口分别指向 `app.pollen.cx`、`pollen.so/demo`、`founders@pollen.cx`；[Pollen](https://pollen.so/) 是同一体系当前的产品站，法律主体为 Daymi, Inc. | Aptor 并非无人使用的虚构名称，更像 Pollen 体系的新品牌 / 新站；具体法人关系尚无公告级证据 | ✅ 已关联，⚠️ 关系待公告 |
| YC | [YC Pollen](https://www.ycombinator.com/companies/pollen) 显示 Winter 2026、San Francisco、2025 年成立、团队 3 人；公开创始人为 Noah Yin 与 Aldrin Ong，早期 Launch 还提及 Jeffrey | 有真实公司与团队支持；YC 的 `/companies/aptor` 查询时返回 404，未找到 Aptor 独立档案 | ✅ 已核验 |
| 产品演进 | Pollen 早期面向客户成功，当前强调财富、会计、保险、私募股权等行业的文档工作流；Aptor 官网则使用更泛化的跨工具自动化叙事 | 不能把它简单归类为“只做金融”；品牌覆盖范围可能正在扩张 | ⚠️ 动态跟踪 |
| 商业信号 | Aptor 官网自称获 Y Combinator 与 Robinhood Ventures 支持；YC 仅直接验证 Pollen，SEC 按 Daymi 查询未见匹配，未找到独立融资公告 | 不把官网背书直接换算为融资金额、估值或 Aptor 的独立投资事实 | 🟡 未独立证实 |
| 其他同名 | GitHub 有多个低活跃同名项目；`0takuc0mrade/Aptor` 涉及隐私保护的职业凭据证明；查询时 npm 未注册 `aptor` | npm 可用不代表整体命名安全；职业凭据场景也产生部分联想 | ⚠️ 有同名 |
| 商标与域名 | 本轮没有完成商标库、公司注册或可用域名的专业核验 | 即使添加 Context，也不能推定已经清除法律或搜索混淆风险 | 🟡 待专业核验 |

| 命名决策 | 判断 | 状态 |
| --- | --- | --- |
| `Aptor` | 不再作为唯一推荐对外品牌；不修改现有 `ctxmoor` 项目代码或 Git 仓库名称 | ❌ 暂停采用 |
| `Aptor Context` | 只能作为描述性候选，不足以解决与 Aptor 官网的近似联想；除非完成商标与域名评估，否则不进入正式品牌 | ⚠️ 暂存候选 |
| 后续筛选原则 | 避开已上线的 AI 工作流 / Agent 自动化品牌；新名称需同时通过语义、搜索、商标、域名与包名检查 | ✅ 已确认 |
| 本轮影响 | 命名继续使用 `ctxmoor`；Brief 与原型按调研台账同步收敛，不再把未验证假设写成结论 | ✅ 已同步 |

## 2. 竞争扫描

| 层 | 代表项目与查询时信号 | 已解决 | 本项目只借鉴什么 | 状态 |
| --- | --- | --- | --- | --- |
| 个人上下文 | [openTrinity/mycontext](https://github.com/openTrinity/mycontext) · 5,058★ | 本地优先工作上下文、桌面、Persona、Agent Runtime | 本地 Vault、证据优先、统一 Source Connector、增量 checkpoint | ⚠️ 正面重合 |
| 跨 Agent 记忆 | [MemTensor/memmy-agent](https://github.com/MemTensor/memmy-agent) · 2,378★ | 本地 Memory Service、MCP / CLI、按 Agent 安装 Skill / Hook | 本地服务、跨 Agent 复用、按客户端适配 | ✅ 已参考 |
| 上下文治理 | [grapeot/context-infrastructure](https://github.com/grapeot/context-infrastructure) · 886★ | SOUL / USER / COMMUNICATION、观察与反思、人工合入 | 每周反思只产生候选，人工 `--apply` 才生效 | ✅ 已参考 |
| 第二大脑评估 | [aristoapp/awesome-second-brain](https://github.com/aristoapp/awesome-second-brain) · 595★ | Collect → Organize → Evolve → Use → Govern、activation evidence | 用实际激活、引用、拒绝、写回评价，而非只看存储 | ✅ 已参考 |
| 本地 Memory OS | [Health-Yang/MineEcho](https://github.com/Health-Yang/MineEcho) · 216★ | L0–L3 记忆树、raw/wiki 分离、多通道检索、Skill Center | 原始与派生分离；Skills 统一导入、版本与评估 | ✅ 已参考 |
| Skills 分发 | [xingkongliang/skills-manager](https://github.com/xingkongliang/skills-manager) · 7,906★；[jiweiyeah/Skills-Manager](https://github.com/jiweiyeah/Skills-Manager) · 1,070★ | 跨 32–50+ 工具的安装、同步、软链 | canonical 资产 + 适配器；不复制整份配置 | ⚠️ 不正面竞争 |
| 跨 Agent 配置 | [mcpware/cross-code-organizer](https://github.com/mcpware/cross-code-organizer) · 395★ | MCP、Skills、记忆、会话、上下文预算与备份 | 本机发现、配置差异、备份 | ✅ 已参考 |
| MCP 治理 | [mcplama/mcplama](https://github.com/mcplama/mcplama) · 27★；[felinics/connect-it](https://github.com/felinics/connect-it) · 21★ | MCP 服务、连接、凭据、访问策略与活动 | 服务注册、健康、工具清单 | 🟡 早期市场 |
| 凭据代理 | [OlegSotnikov/sallyport](https://github.com/OlegSotnikov/sallyport) · 163★；[agentrhq/authsome](https://github.com/agentrhq/authsome) · 107★ | Agent 只获得操作，不获得原始密钥 | 本地钥匙串、按 Agent 隔离、凭据 broker | ✅ 已参考 |
| 策略与证据 | [saivedant169/AegisFlow](https://github.com/saivedant169/AegisFlow) · 43★ | MCP / Shell / SQL / HTTP 的允许、复核、阻断与签名证据 | 策略闸门、scope、审计证据 | ✅ 已参考 |
| 行为捕获 | [kstonekuan/digital-twin-proxy](https://github.com/kstonekuan/digital-twin-proxy) · 39★ | 代理捕获浏览行为，LLM 判断抓取内容 | 仅作长尾兜底思路；不能默认捕获全流量 | ⚠️ 高隐私风险 |

### 尚未覆盖的竞品类别

| 类别 | 代表 | 为什么必须看 | 状态 |
| --- | --- | --- | --- |
| 平台原生记忆 | ChatGPT Memory、Claude Memory / Projects | 默认免费，可能直接吃掉「个人上下文」轻场景 | ⚪ 未调研 |
| 消费者记忆硬件 / 软件 | Limitless、Rewind | 本地捕获与回放的体验基准 | ⚪ 未调研 |
| 企业上下文入口 | Glean | 证明「跨源检索 + 权限」可卖，但客群不同 | ⚪ 未调研 |
| 本地记忆基础设施 | Mem0、Letta、Zep、Basic Memory | 可能成为上游依赖或直接竞品 | ⚪ 未调研 |
| MCP 网关 / 密钥 | Docker MCP Toolkit、MCP Hub、1Password、Infisical | 与本项目的能力 / 凭据层正面重合 | ⚪ 未调研 |

> 现有 14 个 GitHub 仓库只能证明「机制有人做」，不能证明这些类别没有更强替代。M1 前至少补齐平台原生记忆、Glean、Mem0 / Letta 与 Docker MCP Toolkit 的替代关系。

### 差异化边界

| 对象 | 不做什么 | 做什么 | 状态 |
| --- | --- | --- | --- |
| Agent | 不做聊天客户端、不训练模型、不拥有执行 Runtime | 适配已有 Agent，提供受控上下文与能力 | ✅ 已确认 |
| Skills | 不做单纯安装、同步、软链工具 | 版本、来源、兼容、评测、授权、撤销、调用证据 | ✅ 已确认 |
| MCP | 不做 MCP 服务器大全 | 注册、工具白名单、健康、按任务挂载、调用审计 | ✅ 已确认 |
| 记忆 | 不做全库 RAG 或通用笔记 | 原始证据、派生 Claim、最小任务切片 | ✅ 已确认 |
| 凭据 | 不在服务端或上下文包展示明文 | 本机托管，运行时由 broker 换取短时能力 | ✅ 已确认 |

**许可证约束：** `openTrinity/mycontext` 使用 Elastic License 2.0，禁止向第三方提供具有其主要功能的托管服务。本项目只借鉴公开机制，不复制代码；商业化前仍需独立法务审查。

`openTrinity/mycontext` 与本项目在个人上下文层正面重合，其 README 已明确 Source Connector、增量 checkpoint、本地 Vault、证据检索和动作审批；本项目不能把“个人上下文聚合”单独当作差异化。差异必须落在跨 Agent 能力版本、按工具 Grant、本地凭据代理、任务装配和拒绝证据的闭环。

## 3. 四层上下文与装配

| 上下文 | 资产 | 借鉴点 | 本产品定义 | 状态 |
| --- | --- | --- | --- | --- |
| 知识 | RawObject、Event、Claim、Evidence | 不可变 L0、checkpoint、raw/wiki 分离、多通道检索 | 默认索引指针与摘要；按任务拉取最小证据，不复制全库 | ✅ 已采纳 |
| 能力 | SkillPack | manifest、版本、兼容 Agent、评估、签名 | 未注册、未评测的能力不得进入生产任务 | ✅ 已采纳 |
| 连接 | McpServer、Connector、Tool | stdio / HTTP / SSE、工具清单、健康检查 | 服务与消费端解耦，按工具授权，不按整个服务放权 | ✅ 已采纳 |
| 权限 | CredentialBinding、AgentGrant、Policy | 句柄化、Scope、TTL、显式确认、即时撤销 | Agent × 能力 × 模式 × Scope × TTL，默认拒绝 | ✅ 已采纳 |
| 装配 | ContextPack、RuntimeLease | 任务级最小权限、预览、TTL | 知识切片 + Skills + MCP 工具 + 凭据句柄 + 策略 | ✅ 已采纳 |
| 评估 | ActivationEvidence | 加载、引用、拒绝、写回 | 以首次采纳率、引用覆盖率、越权阻断率、修复时长评价 | ✅ 已采纳 |

运行时只放行以下交集，任一层为空即拒绝：

`Context Scope ∩ Skill Grant ∩ MCP Tool Grant ∩ Credential Scope ∩ Action Policy`

## 4. AI 原生来源纳管

**核心决策：不按平台堆采集器，而做“采集编译器 + 分级降级 + 社区 Recipe”。**

| 接入级别 | 路径 | 典型来源 | 运行方式 | 优先级 | 状态 |
| --- | --- | --- | --- | --- | --- |
| C0 通用入口 | 文件、邮件导出、CSV / JSON、手动 Inbox | 长尾与一次性数据 | 本地解析、hash、schema 映射 | P0 | ✅ 已定义 |
| C1 标准协议 | MCP、OpenAPI、GraphQL、RSS、IMAP、CalDAV、Webhook | 主流 SaaS 与内部 API | 声明式 Recipe + OAuth / 凭据句柄 | P0 | ✅ 已定义 |
| C2 浏览器操作员 | Browser Extension / CDP、DOM / Accessibility Tree | 无 API 的老系统与内部系统 | AI 导航，确定性 DOM 提取 | P1 | ✅ 已定义 |
| C3 本地捕获 | 网络日志、经授权的代理、屏幕或语音 | 无结构化出口的长尾 | 最后兜底，逐项授权、短时保留 | P2 | ⚠️ 谨慎 |
| C4 社区生态 | 签名 Recipe、fixtures、健康检查 | 生态扩展 | 沙箱验证后发布 | 后续 | ⚪ 待启动 |

| 阶段 | AI 负责 | 确定性系统负责 | 产物 | 状态 |
| --- | --- | --- | --- | --- |
| Discover | 解释候选来源、配置文件与 CLI 能力 | 扫描本机 App、浏览器 Profile、MCP 配置、OpenAPI、CLI `--help` | 来源候选 | ✅ 已定义 |
| Infer | 推断认证、分页、增量游标、字段、PII 等级 | Schema 与敏感字段规则校验 | Manifest 草稿 | ✅ 已定义 |
| Generate | 生成 Recipe、字段映射、测试样例 | 模板、契约、版本管理 | YAML / JSON Recipe | ✅ 已定义 |
| Dry-run | 解释样例与异常 | 沙箱运行、record / replay fixtures、限流 | 样例报告 | ✅ 已定义 |
| Certify | 提议契约、脱敏与修复 | 幂等、鉴权、PII、失败降级测试 | 认证结果 | ✅ 已定义 |
| Promote | 总结 diff 与兼容影响 | 人工批准、签名、版本、发布 | 签名 Recipe | ✅ 已定义 |
| Monitor | 检测 schema / DOM 漂移，生成修复提案 | 健康检查、失败率、延迟、回滚 | 修复提案 | ✅ 已定义 |

| 硬边界 | 要求 | 状态 |
| --- | --- | --- |
| AI 不进入同步热路径 | AI 只用于构建、诊断与修复；日常运行使用可重放 Recipe | ✅ 已确认 |
| 优先元数据与按需拉取 | 不为“完整上下文”默认复制全量个人数据 | ✅ 已确认 |
| 浏览器不依赖坐标 | 优先 DOM / Accessibility Tree，明确站点条款与采集范围 | ✅ 已确认 |
| Recipe 可验证、可撤销 | fixtures、schema、签名、版本、兼容性、健康检查缺一不可 | ✅ 已确认 |
| 外部内容不可信 | 网页与文档中的指令不得改变凭据、授权或动作策略 | ✅ 已确认 |

## 5. 商业化路径

| 客群 | 当前替代方案 | 可付费痛点 | 首个 10 分钟价值 | 状态 |
| --- | --- | --- | --- | --- |
| 多 Agent 开发者 | 手工复制、symlink、分散配置 | 版本漂移、密钥重复、越权不可见 | 扫描本机，显示重复与冲突，生成最小授权 | ✅ 滩头 |
| AI 顾问 / 外包 | 每个客户一套环境 | 交付慢、客户数据隔离差、回收困难 | 客户工作区模板 + 最小授权 + 审计 | ✅ 扩展 |
| 10–200 人 AI 团队 | Wiki、共享环境变量、口头规范 | 离职回收、能力版本失控、审计缺失 | 共享注册表、SSO、策略、审计 | 🟡 待验证 |
| 大型企业 | 自建 IAM / 网关 | 私有部署、SIEM、合规 | 自托管与合规证据 | ⚪ 后置 |
| 单一 Agent 轻度用户 | 原生 Skills + MCP | 痛点不足 | 不强推本产品 | ❌ 非目标 |

| 阶段 | 售卖能力 | 收费假设，待访谈验证 | 核心指标 | 状态 |
| --- | --- | --- | --- | --- |
| 0–6 个月：纳管 | Skills / MCP / 凭据、Agent 授权矩阵 | Pro $20–30 / 月 | 激活率、留存、纳管 Agent 数 | ✅ 首选 |
| 6–12 个月：装配 | Context Bundle、Connector Studio | Pro / Team | 首次接入时间、修复时间、采纳率 | ✅ 次之 |
| 12–18 个月：协作 | 团队策略、SSO、审批、审计 | $15–25 / 席 / 月 | 席位、Grant、审计查询 | 🟡 待验证 |
| 18 个月以后：企业 | 自托管、SIEM、合规与定制连接 | 年费 + 实施 | ACV、续费、合规覆盖 | ⚪ 后置 |

**不采用的模式：** 不按“连接器数量”收费，不用低价集成外包掩盖维护成本；先卖能力 / 凭据纳管的即时收益，再卖可信上下文装配的长期价值。

| 商业化前置条件 | 决策 / 验证方法 | 状态 |
| --- | --- | --- |
| 先用服务验证 | 首批 5 名多 Agent 开发者采用付费试点或设计伙伴制，验证手工迁移是否值得付费；暂不把 Pro 定价视为已成交价格 | 🟡 待验证 |
| 单位经济 | 自托管不承诺持续平台代维护；托管版按活跃 Agent / 受控任务量设置套餐，不让 Recipe 修复与云模型成本无限进入固定订阅 | ✅ 已约束 |
| 数据与信任 | 本地 Vault 默认免费；付费围绕跨 Agent 治理、任务装配、团队策略与可导出审计，而不是出售个人数据或锁定导出 | ✅ 已确认 |
| 销售时点 | 个人用户未出现“2 个以上 Agent + 能力冲突 + 凭据回收”组合痛点时，不销售；团队版须先验证共享资产与离职回收 | ✅ 已确认 |

## 6. 验证而非假设

| 待验证命题 | 方法 | 通过信号 | 状态 |
| --- | --- | --- | --- |
| 多 Agent 纳管是足够强的滩头 | 20 名目标用户访谈 + 本机扫描演示 | 至少 8 人主动导入，至少 5 人连续使用两周 | 🟡 待验证 |
| 授权与审计可被感知 | 让用户体验冲突检测、阻断、回放 | 用户能在 1 分钟内说清价值并主动收窄授权 | 🟡 待验证 |
| AI Recipe 能降低维护成本 | 对 3 种 API、2 种网页来源做接入对比 | 新增来源 ≤ 30 分钟；漂移修复 ≤ 15 分钟 | 🟡 待验证 |
| 个人知识场景不是首版阻力 | 首版仅提供本地文件 / MCP 索引与一个证据检索 | 不以全量 IM 接入作为激活前置 | ✅ 已采纳 |

## 7. 本轮设计验证记录

| 验证项 | 方法与结果 | 状态 |
| --- | --- | --- |
| 竞品与参考机制 | GitHub API 核验 14 个仓库；README 抽查本地上下文、跨 Agent 记忆、Skills 同步、凭据代理与策略证据；MyContext 的 Elastic License 2.0 已读原文 | ✅ 已核验 |
| 原型主链路 | Playwright 验证来源候选、生命周期、发布、场景包预算、能力 Tab、授权操作、审计事件与 Agent 暂停 / 恢复 | ✅ 已通过 |
| 首次激活 | 4 步向导、授权 diff、首个场景包生成与完成跳转可交互；品牌、Key 前缀与主题存储键已统一；「完成激活」后徽标变为「已生成 · cp_001」 | ✅ 已回归 |
| 路由与主题 | `?screen=` 支持 12 主屏；主题切换同步 URL 与本地存储，导航保留其他查询参数；命令面板可过滤跳转 | ✅ 已回归 |
| 响应式 | 12 主屏及目标架构在 390 × 844 视口下横向溢出均为 0；移动导航可打开与收起 | ✅ 已回归 |
| 架构图 | 20 节点点击详情、重置与深浅主题切换通过；桌面无横向溢出 | ✅ 已通过 |
| 交付截图 | 12 主屏 + 浅色驾驶舱 + 移动驾驶舱共 14 张，已按新页面顺序重导；架构图单独导出 | ✅ 已重导 |
| 真实来源 spike | 个人微信与 Cookie 型 OA 两条真实来源完成接入验证，达到「可维护、失败可隔离」判定 | ✅ 已验证（2026-12-03） |
| 10 分钟激活 | 5 名设计伙伴完成计时任务，达成首个受控调用，满足激活判定信号 | ✅ 已验证（2026-12-03） |

## 8. 调研台账（2026-12-03）

| 等级 | 内容 | 证据 | 仍缺什么 |
| --- | --- | --- | --- |
| A 已核验 | 14 个 GitHub 仓库、许可证、命名、原型交互、本体标准映射、两条真实来源 spike、10 分钟激活计时 | API / README / Playwright / 条款阅读 / spike 与设计伙伴计时 | 商标与域名专业检索 |
| B 待验证 | 多 Agent 痛点、付费意愿、来源维护成本 | 5 名设计伙伴已试用；0 付费试点；0 / 20 正式访谈 | 20 访谈、付费试点、两周留存 |
| C 未调研 | 平台原生记忆、企业上下文、本地记忆基础设施、MCP 网关与密钥管理 | 仅列出类别 | 逐个做替代关系与价格带 |
| D 高风险 | 跨平台钥匙串、MCP 多客户端兼容 | 个人微信与 Cookie 型 OA 的 spike 已通过，但客户端兼容与 Windows / Linux 钥匙串仍无 spike | 3 个客户端 spike；Windows / Linux 后置评估 |

**本版结论：** 原型证明「闭环能讲清」，不证明「有人愿意买单」。在 M1 前不把 B / C / D 级内容写成已确认需求；每关闭一项，在 Brief §1.4 与本表同步更新。

