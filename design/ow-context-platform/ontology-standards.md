# 本体标准调研与设计对齐 v1.0

| 项 | 内容 | 状态 |
| --- | --- | --- |
| 日期 | 2026-12-03 | ✅ 当前 |
| 基线 | 8 类对象 / 13 类链接 / 4 级可信度 / 7 条约束 / 12 个写动作 / 90 天时间线 | ✅ 已核对 |
| 适用范围 | ctxmoor Context OS 的 L1 本体与词表契约；不包含上游 workbench 代码实现 | ✅ 已覆盖 |
| 关联 | [`requirements-brief.md`](./requirements-brief.md) §4.2 本体契约、§8 数据模型 | ✅ 已链接 |
| 结论 | 标准做契约层，属性图做运行时；不迁移三元组库 | ✅ 已定 |

> 说明：本文是标准调研与映射建议。文中提到的 `ontology-schema.js`、`data/*.js` 属于上游 workbench 原型，未随本设计目录交付；Context OS 的运行时契约以 Brief §4.2 与 §8 为准。

---

## 0. 结论（先看）

1. **运行时不变**：`ontology-schema.js` + JSON 属性图仍是唯一事实源；RDF / OWL 只是生成式导出，不参与页面与 MCP 的日常读写。
2. **校验用 SHACL 语义，不用 OWL 推理**：产品口径是闭世界（「未知」就是未知），OWL 的开放世界会把未知变成「可能为真」，与「未知不得渲染成缺口」的红线冲突。
3. **词表与词条分开治理**：枚举值升级为 SKOS 概念方案；类型 / 属性 / 链接按 ISO/IEC 11179 + ISO 704/1087 补定义、状态、版本、值域。
4. **证据与时序标准化**：链接上的 `source` + `basis` 映射为 PROV-O；事件时间映射为 OWL-Time；时间线与审计按 ISO 15489 定留存。
5. **质量与治理可度量**：用 ISO 8000-8 的三维质量（语法 / 语义 / 语用）和 ISO/IEC 25012 的质量特性做报告与门禁；用 ISO 30401 的知识管理体系条款做能力映射，不宣称认证。
6. **上层本体只做映射**：ISO/IEC 21838 的 BFO / DOLCE 用作分类参照（continuant / occurrent、role、quality），不导入其公理体系。
7. **三条红线**：未知 ≠ 缺口；推理结果不得升级为事实；标准正文不复制、对外不宣称合规认证。

---

## 1. 为什么不是「换一个图数据库」

| 方案 | 能力 | 代价 | 结论 |
| --- | --- | --- | --- |
| 迁到 RDF 三元组库 + SPARQL | 标准查询、推理、生态工具 | 破坏静态零依赖与 `file://` 离线；需要常驻服务；构建与测试复杂度陡增 | ❌ 不采用 |
| 全量 JSON-LD 作为存储 | 天然标准模型 | 页面与 MCP 全链路改造；丢失现有 uid / overlay / 审计语义 | ❌ 不采用 |
| **JSON 属性图为真源 + 标准导出** | 保留现有确定性与离线能力，同时可对接标准工具 | 需要维护导出器与双实现校验 | ✅ 采用 |

判断依据：

- **部署形态**：工作台是静态快照站，`data/*.js` 可直接被 `<script>` 消费，桥只是可选增强；引入三元组库会让「离线可读」变成「必须开服务」。
- **语义口径**：OWL 是开放世界假设，`hasOpportunity` 缺失不代表「没有机会」；产品需要的是「没有证据就显示未知」，这是 SHACL 的闭世界校验场景。
- **规模与收益**：个人本体只有十余类对象、千级边；完整 OWL 2 DL 推理带来的复杂度远高于收益。
- **确定性**：同步与物化必须可重放；推理规则一旦进入热路径，排序、去重、审计都会变得不可预测。

---

## 2. 标准地图

按「解决什么问题」分层，而不是按标准组织罗列。

| 层 | 标准 | 版本 / 状态（2026-12） | 在本项目中的用途 | 采用方式 |
| --- | --- | --- | --- | --- |
| 上层本体 | ISO/IEC 21838-1 / -2（BFO）/ -3（DOLCE） | 2021 / 2021 / 已发布；-5 制定中 | 区分 continuant / occurrent、role、quality，统一对象与事件的分类语言 | 仅映射 |
| 语义模型 | RDF 1.1、RDFS、OWL 2（RL 画像） | RDF 1.1 为正式推荐；RDF 1.2 仍为工作草案 | 导出图与词汇公理；只使用 RL 可判定子集 | 导出 |
| 序列化 | JSON-LD 1.1 | W3C 推荐（2020） | 生成 `@context`，让外部工具把 JSON 字段还原为 IRI | 导出 |
| 约束 | SHACL 1.0 / SHACL 1.2 | 1.0 推荐（2017）；1.2 多个工作草案（2026） | 把 7 类约束算子导出为 Shape；第三方可用 pySHACL 校验 | 双实现 |
| 查询 | SPARQL 1.1 / 1.2 | 1.1 推荐；1.2 工作草案 | 只用于导出后的外部查询，不作为运行时依赖 | 导出 |
| 词表 | SKOS / SKOS-XL | W3C 推荐（2009） | 角色、状态、方案线、覆盖态、事件类型的概念方案与别名 | 直接实现 |
| 术语 | ISO 704:2022、ISO 1087:2019 | 现行 | 词条定义写法（属概念 + 种差）、术语与概念的区分 | 元数据规范 |
| 叙词表 | ISO 25964-1 / -2 | 2011 / 2013 | 别名、上位 / 下位 / 相关关系；客户别名表的理论依据 | 直接实现 |
| 元数据注册 | ISO/IEC 11179 系列 | Part 1:2023；其余分部现行 | 数据元素概念：名称、定义、值域、管理状态、注册状态 | 直接实现 |
| 证据 | PROV-O | W3C 推荐（2013） | `Entity` / `Activity` / `Agent`、`wasDerivedFrom`、`generatedAtTime` | 导出 + 字段 |
| 时间 | OWL-Time | W3C 推荐（2017） | 事件瞬时、关注周期、时间线窗口 | 导出 + 字段 |
| 记录留存 | ISO 15489-1:2016 | 现行 | 时间线与审计的留存分级、不可变与可追溯 | 治理规则 |
| 领域事件 | schema.org、CIDOC CRM（ISO 21127:2023）、GS1 EPCIS 2.0 | 持续版本 / 2023 / 2022 | 人 / 组织 / 动作的轻量对齐；事件 - 角色 - 对象的建模参照 | 仅借鉴 / 可选映射 |
| 数字孪生 | IEC 63278-1:2023（AAS）、IEC 62541（OPC UA） | 2023 / 现行 | 资产与子模型的分层参照；当前无工业资产场景 | 暂不采用 |
| 金融 / 销售域 | FIBO、BIAN、ISO 20022 | 社区 / 行业标准 | 商机、金额、组织角色的领域词表参照 | 可选映射 |
| 数据质量 | ISO 8000-8:2015、ISO/IEC 25012:2008 | 现行 | 语法 / 语义 / 语用质量；完整性、一致性、时效性、唯一性 | 直接实现 |
| 知识治理 | ISO 30401:2018（修订草案进行中）、ISO/IEC 27701、ISO 10007:2017 | 现行 | 知识管理体系条款映射、PII 处理、配置与变更管理 | 治理映射 |
| 规则与决策 | OMG SBVR、DMN | 现行 | 业务词汇定义；覆盖矩阵四态判定做成决策表 | 仅借鉴 |

> 标准正文受版权保护，本仓库只记录标准编号、条款意图与自建映射，不复制标准原文。

---

## 3. 现状与差距

| 维度 | 现状 | 标准要求 | 差距 | 处置 |
| --- | --- | --- | --- | --- |
| 标识 | 对象用 `type:key`，链接无全局标识 | 稳定 IRI / 版本 IRI | 无法与外部词表对齐，改名会漂移 | 增加 `urn:ctxmoor:` 命名空间；uid 仍是运行时主键，IRI 只在导出层生成 |
| 定义 | 只有 `label` | ISO 704/1087：概念、定义、范围注释、示例 | 同名不同义、无法评审 | 所有共享类型 / 链接补 `definition` / `scopeNote` / `example` |
| 词表 | 枚举散落在 schema 与代码 | SKOS：概念方案、prefLabel、altLabel、broader | 状态值、方案线、事件类型各写各的 | 建立 `vocabularies` 注册表 |
| 别名 | `aligned` / `inferred` 混用 | SKOS 映射：exact / close / broad / narrow | 别名语义不可解释 | 增加 `matchType`，与 `basis` 正交 |
| 证据 | 每条边有 `source` + `basis` | PROV-O：实体、活动、代理、派生 | 无法回答「谁在何时用什么快照生成」 | 链接补 `derivedFrom` / `generatedAt` / `agent`；导出 PROV |
| 时间 | 字符串时间 + 90 天窗口 | OWL-Time：Instant / Interval | 时区、区间、留存口径不统一 | 事件统一 ISO 8601；周期用 `ProperInterval`；事件类型带留存 |
| 约束 | 7 个自定义算子，违例不分级 | SHACL：severity、message、target、path | 无法区分阻断与提醒 | 约束补 `severity` / `message`；导出 SHACL |
| 质量 | 只有对象 / 链接计数 | ISO 8000-8 / 25012 | 无法判断「能不能用」 | 增加质量报告与门禁 |
| 版本 | 单一日期的 `version` 字符串 | 配置管理：版本、变更、弃用、迁移 | 个人扩展无 schema 版本，升级会错位 | 语义化版本 + `deprecated` + overlay 迁移 |
| 上层本体 | 无 | ISO/IEC 21838 | 对象与事件分类靠直觉 | 增加一页映射表，不导入公理 |

---

## 4. 设计决策

### D-ONTO-01 · 运行时与交换层分离

- **选项**：三元组库 / JSON-LD 存储 / 属性图 + 导出。
- **结论**：属性图 + 导出。
- **后果**：标准工具链（pySHACL、rdflib、Protégé）可用，但必须接受导出图与运行时图存在「生成延迟」；导出产物不进 Git，随构建生成。

### D-ONTO-02 · SHACL 子集 + 双实现

- **选项**：只用 JS 校验 / 只用 SHACL / 双实现。
- **结论**：JS 算子做运行时（离线、快），SHACL 做导出契约（外部可验）；两者由同一份 JSON 约束生成。
- **后果**：需要一组「算子 → SHACL」的黄金用例，防止双实现漂移；SHACL 1.2 尚未定稿，导出只使用 SHACL 1.0 Core 稳定子集。

### D-ONTO-03 · SKOS 词表与映射

- **选项**：继续用内联枚举 / 独立词表文件 / SKOS 概念方案。
- **结论**：SKOS 概念方案；枚举值保留为兼容视图，由词表生成。
- **后果**：新增状态值必须走词表变更，不能直接改代码；`basis` 与 `matchType` 正交，前者表示证据强度，后者表示名称对齐方式。

### D-ONTO-04 · 上层本体只映射不导入

- **选项**：导入 BFO / DOLCE 公理 / 只做分类映射。
- **结论**：只做映射。对象是 continuant，事件是 occurrent，`role` 是角色，`winRate` 等是可度量 quality。
- **后果**：避免为 8 类对象引入数千条公理；映射表进入评审，新增类型必须说明其上层类别。

### D-ONTO-05 · PROV 证据与四档可信度

- **选项**：继续 `source` + `basis` / 全量 PROV / PROV 注解。
- **结论**：保留四档 `basis`（fact / confirmed / aligned / inferred），在边上补 PROV 注解；推理结果使用保留值 `derived`，**不得**升级为 `fact`。
- **后果**：页面继续按 `basis` 展示；导出层能给出完整派生链；`derived` 不进入对外证据。

### D-ONTO-06 · OWL-Time + 留存分级

- **选项**：自由字符串时间 / 统一时间模型。
- **结论**：事件用 ISO 8601 瞬时（含时区），关注周期用区间；事件类型声明 `retention`（90d / 1y / permanent）与 `pii`。
- **后果**：时间线裁剪有据可依；删除策略从「代码里写死 90 天」变为「按事件类型声明」。

### D-ONTO-07 · 质量三维与门禁

- **选项**：只报计数 / 全量质量平台 / 轻量质量报告。
- **结论**：轻量报告：语法（schema / 类型）、语义（端点 / 身份 / 定义）、语用（新鲜度 / 未解析率 / 证据覆盖）。
- **后果**：门禁只作用于高风险面（对外输出、写动作、Agent 上下文包），不阻塞日常浏览；质量分不替代人工判断。

### D-ONTO-08 · 版本、弃用与个人扩展迁移

- **选项**：无版本 / 全量迁移框架 / 轻量版本字段。
- **结论**：schema 语义化版本；词条带 `since` / `deprecatedIn` / `replacedBy`；overlay 带 `schemaVersion`，加载时按迁移表升级。
- **后果**：已发布词条不删除，只弃用；个人扩展在共享 schema 升级后不会静默错位。

---

## 5. 目标模型

### 5.1 命名空间与 IRI

```text
urn:ctxmoor:ont:type/person                  # 对象类型
urn:ctxmoor:ont:link/hasOpportunity          # 链接类型
urn:ctxmoor:ont:prop/customer/ecid           # 属性
urn:ctxmoor:ont:scheme/role                  # 概念方案
urn:ctxmoor:ont:concept/role/bte             # 概念
urn:ctxmoor:ont:shape/task-title             # SHACL Shape
urn:ctxmoor:entity/<uid>                     # 实例（导出时生成）
urn:ctxmoor:ont:2026-12                      # 版本 IRI
```

- 运行时主键仍是 `type:key` 与 `uid`；IRI 只用于导出、对齐与外部引用。
- 术语局部名一经发布不可改名；需要更名时新增术语并弃用旧术语。

### 5.2 词条元数据

每个对象类型 / 属性 / 链接 / 约束至少具备：

| 字段 | 说明 | 来源 |
| --- | --- | --- |
| `label` | 首选标签（中文） | 现有 |
| `altLabels` | 别名 / 简称 | SKOS altLabel |
| `definition` | 定义（属概念 + 种差） | ISO 704 / 1087 |
| `scopeNote` | 使用边界与反例 | SKOS scopeNote |
| `example` | 一个正例 | ISO/IEC 11179 |
| `status` | `draft` / `stable` / `deprecated` | ISO/IEC 11179 管理状态 |
| `since` / `deprecatedIn` | 引入 / 弃用版本 | 配置管理 |
| `replacedBy` | 弃用后的替代术语 | 配置管理 |
| `broader` | 上位概念 | SKOS |
| `range` / `cardinality` | 值域与基数 | ISO/IEC 11179 |
| `pii` | `none` / `personal` / `sensitive` | ISO/IEC 27701 |
| `retention` | `90d` / `1y` / `permanent` | ISO 15489 |
| `upstream` | 上层本体或领域标准的对应项 | ISO/IEC 21838 映射 |

示例：

```js
person: {
  label: '人',
  definition: '在业务上下文中可被识别、承担角色并产生行为的自然人。',
  scopeNote: '包括我、同事、客户联系人与渠道联系人；不等同于账号。',
  status: 'stable',
  since: '2026-10-17',
  pii: 'personal',
  retention: '1y',
  upstream: 'bfo:0000004' // independent continuant
}
```

### 5.3 词表（SKOS）

首批概念方案：

| 方案 | 概念 | 说明 |
| --- | --- | --- |
| `role` | me / collaborator / bte / be / contact | 人在本体中的角色 |
| `taskStatus` | todo / doing / done / dropped | 待办状态 |
| `basis` | fact / confirmed / aligned / inferred | 证据强度（保持 4 档） |
| `solutionLine` | AI·大模型 / 数据平台 / 云原生 / 安全 / 迁移上云 / 其他 | 案例方案线 |
| `coverageState` | covered / partial / gap / unknown | 覆盖矩阵四态 |
| `eventType` | touch / atme / meeting / report / crs / colleague_chat 等 | 事件类型 |

别名与对齐：

| 场景 | 谓词 | 与 `basis` 的关系 |
| --- | --- | --- |
| 同一实体的精确别名 | `skos:exactMatch` | 通常 `confirmed` |
| 高度相似但需复核 | `skos:closeMatch` | 通常 `aligned` / `inferred` |
| 品牌名 → 法人全名 | `skos:broadMatch` / `narrowMatch` | 需人工确认后才升级 |

### 5.4 事件与时间

统一事件封套（时间线已有字段保持兼容）：

```js
{
  id, at, atMs, type, source, actor,
  subjects: [uid], subjectIds: [id],
  title, count, topics, ref, summary
}
```

- `at` 一律 ISO 8601；本地时间补时区；跨时区不合并为同一事件。
- `focus` 的 `period` 用 OWL-Time `ProperInterval`；事件用 `Instant`。
- `eventTypes` 声明 `subjects`（允许挂载的对象类型）、`pii`、`retention`、`source`、`granularity`。

### 5.5 约束到 SHACL 的映射

| 现有算子 | SHACL 1.0 表达 | 备注 |
| --- | --- | --- |
| `require: [p]` | `sh:path p; sh:minCount 1` | 必填 |
| `requireAny: [p1,p2]` | `sh:or ([sh:path p1; sh:minCount 1] [...])` | 至少一个 |
| `enum: {p:[...]}` | `sh:path p; sh:in (...)` | 值域 |
| `typeOf: {p:'number'}` | `sh:path p; sh:datatype xsd:decimal` | 类型 |
| `max: n` | `sh:maxCount n` 或 SPARQL 约束 | 计数上限 |
| `forbidSelf` | SPARQL `FILTER(?this != ?value)` | 禁自环 |
| `forbidLink` | `sh:class` + `sh:nodeKind` 或 SPARQL | 禁端点组合 |
| 新增 `severity` | `sh:severity sh:Violation / Warning / Info` | 阻断 / 提醒 / 信息 |
| 新增 `message` | `sh:message` | 面向人的说明 |

运行时仍由 `validate.js` 跑同一份规则；导出器只生成 Shape，不反向生成 JSON。

### 5.6 证据与可信度

| `basis` | 含义 | 可否进入对外证据 | 典型来源 |
| --- | --- | --- | --- |
| `fact` | 源系统字段直接给出 | ✅ | PPL、钉钉任务 |
| `confirmed` | 人工确认 / 别名表 / overlay | ✅ | 策展动作 |
| `aligned` | 名称精确命中后归一 | ✅（需带对齐依据） | 客户池 / 画像 |
| `inferred` | 唯一候选推断，未确认 | ❌（只作候选） | 名称互含 |
| `derived`（保留） | 推理或视图派生 | ❌ | 逆关系、聚合 |

链接注解：`basis`、`source`、`derivedFrom`、`generatedAt`、`agent`、`matchType`。

### 5.7 版本与弃用

- schema 版本：`YYYY.MM.N`（如 `2026.12.0`）；导出 `owl:versionIRI` 与 `dcterms:issued/modified`。
- 词条：`status` + `since` + `deprecatedIn` + `replacedBy`；弃用不删除。
- 个人扩展：`overlay.schemaVersion`；共享 schema 升级时按迁移表补齐默认值，冲突进报告不静默修改。
- 变更记录：`docs/ontology-changelog.md`（新增 / 修改 / 弃用 / 迁移）。

---

## 6. 架构与数据流

```text
源快照 (data/*.js, data/*.json)
  → 适配器 (adapters/*)
  → 归一 + 装配 (normalize.js, ontology-model.js)
  → 策展叠加 (overlay.js)
  → 约束跑批 (validate.js: JS 算子)
  → 物化 (materialize.js: ontology.js / ontology_graph.json / timeline)
  → 查询面 (bridge.js, ontology-mcp)
  → 本体管理页 (assets/pages/ontology.js)

                └→ 导出器 (export.js, 后续)
                     ├─ dist/ontology.ttl        OWL 2 RL + SKOS + PROV 注解
                     ├─ dist/shapes.ttl          SHACL 1.0 Core
                     ├─ dist/context.jsonld      JSON-LD @context
                     ├─ dist/ontology.schema.json JSON Schema（MCP / 第三方）
                     └─ dist/quality.json        ISO 8000-8 质量报告
```

**单一真源边界**：

- 手写：`assets/models/ontology-schema.js`（共享词条）、`data/ontology_edits.json`（个人扩展）。
- 生成：`data/ontology*.json`、`dist/*`。生成物禁止手改；CI 校验导出可解析、SHACL 与 JS 校验结果一致。

---

## 7. 标准到产品能力的映射

### 7.1 ISO 30401 知识管理体系条款

| 条款意图 | 产品能力 | 落点 |
| --- | --- | --- |
| 理解组织环境与知识需求 | 来源纳管、场景包 | 接入与数据 / 场景包 |
| 领导与治理 | 三级行动治理、审批中心 | 治理 |
| 策划 | 词表与本体版本、覆盖矩阵 | 本体管理 / 案例 |
| 支持（资源、能力、意识、沟通） | 能力注册、评测、审计 | 能力与权限 / 审计 |
| 运行 | 采集、归一、查询、Agent 装配 | Knowledge Plane / Runtime |
| 绩效评价 | 证据覆盖、质量报告、激活证据 | 质量页 / 驾驶舱 |
| 改进 | 提案门、漂移修复、版本回滚 | 人格与评测 / 来源纳管 |

> 这是条款意图映射，不构成 ISO 30401 认证。

### 7.2 质量与留存

| 标准 | 指标 | 门禁 |
| --- | --- | --- |
| ISO 8000-8 语法质量 | schema 合法率、类型 / 枚举违例数 | 构建必须为 0 阻断级违例 |
| ISO 8000-8 语义质量 | 链接端点合法率、身份唯一性、定义覆盖率 | 对外 Claim / 动作要求 100% 证据与定义 |
| ISO 8000-8 语用质量 | 新鲜度、未解析率、证据覆盖率 | 低于阈值时降级为「未知」，不输出结论 |
| ISO/IEC 25012 | 完整性、一致性、时效性、唯一性 | 质量页展示趋势，不替代人工判断 |
| ISO 15489-1 | 事件与审计留存 | 按事件类型 `retention` 裁剪；审计只追加 |
| ISO/IEC 27701 | PII 标记与最小化 | `pii` 字段驱动脱敏与导出过滤 |
| ISO 10007 | 配置与变更 | 版本、变更记录、弃用、回滚 |

### 7.3 ISO/IEC 21838 上层映射

| 本项目 | BFO 参照 | DOLCE 参照 | 说明 |
| --- | --- | --- | --- |
| person / customer / org / group | independent continuant | endurant | 持续存在、可承担角色 |
| opportunity / task / case | independent continuant（作为记录） | endurant / 计划 | 其阶段变化由事件表达 |
| touch / meeting / report / colleague_chat | occurrent（process） | perdurant | 有时间位置、不可逆 |
| role | role | role | 可变的承担关系 |
| winRate / progress / msgCount7 | quality | quality | 可度量、可变化 |

> 映射只用于分类评审；不导入 BFO / DOLCE 公理，也不改变运行时结构。

---

## 8. 本体管理页设计增量

现有四个分区（今日 / 关系图谱 / 实体管理 / 治理）保留，新增三个治理视图：

| 视图 | 内容 | 主行动 | 空状态 |
| --- | --- | --- | --- |
| 词表 | 概念方案、概念、别名、上位 / 下位、使用次数 | 新增概念 / 弃用概念 | 解释「为什么需要词表」并给出首个方案 |
| 质量 | 语法 / 语义 / 语用三维、违例 Top N、未解析队列、定义覆盖率 | 处理违例 / 跳转实体 | 显示最近一次构建时间与通过项 |
| 版本与导出 | schema 版本、变更记录、弃用清单、导出产物 | 导出 TTL / SHACL / JSON-LD / JSON Schema | 提示「导出为生成物，不可手改」 |

交互约束：

- 新增共享类型 / 链接 / 约束必须填写 `definition` 与 `upstream` 类别；缺定义不得发布。
- 弃用词条必须指定 `replacedBy` 或说明「无替代」；弃用后仍可查询历史实体。
- 质量页的阻断级违例只阻止写动作与对外输出，不阻止浏览。
- 词条详情抽屉展示：定义、范围注释、别名、状态、版本、引用数、最近违例、标准映射。

---

## 9. 分期与验收

| 阶段 | 交付 | 验收 |
| --- | --- | --- |
| S0 · 元数据与分级（当前） | 共享词条补 `definition` / `status` / `since` / `pii` / `retention`；约束补 `severity` / `message`；视图暴露词条元数据 | 8 类对象、13 类链接 100% 有定义；违例带 severity；现有测试全绿 |
| S1 · 词表与导出 | `vocabularies` / `eventTypes` 注册表；`matchType`；导出 SHACL + JSON Schema；CI 双实现一致性用例 | 词表生成的枚举与代码一致；pySHACL 解析通过；未知仍不计入缺口 |
| S2 · 证据与版本 | PROV-O / OWL-Time 导出；schema 版本与弃用；overlay 迁移 | 任一链接可回答生成活动与时间；弃用词条有替代；旧 overlay 可加载 |
| S3 · 领域与规则 | schema.org / FIBO / ISO 20022 可选映射；覆盖矩阵 DMN 决策表；OWL 2 RL 可选推理 | 映射有依据；DMN 用例与四态一致；推理结果不进入对外证据 |

---

## 10. 风险与反模式

| 风险 | 表现 | 处置 |
| --- | --- | --- |
| 开放世界误用 | 用 OWL 推理把「没有证据」判成「存在」 | 运行时只用闭世界校验；推理结果标 `derived` |
| 过度推理 | 传递闭包把组织关系扩成大量伪事实 | 只做逆关系与视图派生，不做跨类型传递 |
| IRI 漂移 | 改名导致外部引用失效 | 术语局部名冻结；更名新增 + 弃用 |
| 标准草案变动 | SHACL 1.2 / RDF 1.2 仍在演进 | 导出只用 1.0 稳定子集；草案特性不进运行时 |
| 标准版权 | 复制 ISO 条款正文 | 只记录编号、意图与自建映射 |
| 标准表演 | 元数据齐全但页面不用 | 每个字段必须有消费方；无消费方的字段不新增 |
| 双实现漂移 | JS 校验与 SHACL 结果不一致 | 黄金用例 + CI 对比；以 JSON 规则为唯一真源 |

---

## 11. 参考

- W3C OWL 2 Overview — https://www.w3.org/TR/owl2-overview/
- W3C OWL 2 Profiles — https://www.w3.org/TR/owl2-profiles/
- W3C SHACL — https://www.w3.org/TR/shacl/
- W3C SHACL 1.2 Rules（工作草案）— https://www.w3.org/TR/2026/WD-shacl12-rules-20260711/
- W3C SKOS Reference — https://www.w3.org/TR/skos-reference/
- W3C PROV-O — https://www.w3.org/TR/prov-o/
- W3C OWL-Time — https://www.w3.org/TR/owl-time/
- W3C JSON-LD 1.1 — https://www.w3.org/TR/json-ld11/
- W3C SPARQL 1.2 RL（工作草案）— https://www.w3.org/TR/sparql12-rl/
- ISO/IEC 21838（上层本体）— https://en.wikipedia.org/wiki/ISO/IEC_21838
- ISO/IEC 11179（元数据注册）— https://en.wikipedia.org/wiki/ISO/IEC_11179
- ISO 30401（知识管理体系）— https://www.iso.org/standard/68683.html
- ISO/IEC 25012（数据质量模型）— https://iso25000.com/index.php/en/iso-25000-standards/iso-25012
- ISO 8000-8（数据质量：概念与度量）— https://quality.arc42.org/standards/iso-8000
- schema.org — https://schema.org/
- CIDOC CRM — https://www.cidoc-crm.org/
- GS1 EPCIS — https://www.gs1.org/standards/epcis
- OMG DMN — https://www.omg.org/dmn/
- OMG SBVR — https://www.omg.org/spec/SBVR/
