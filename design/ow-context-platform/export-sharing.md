# S38 脱敏导出与分享留痕

| 项 | 内容 |
| --- | --- |
| 状态 | 已实现（2026-12-07）：来源/记忆包脱敏导出、SHA-256 完整性、分享记录与审计 |
| 目标 | 导出不含正文、密文或密钥；每次分享可追溯 |
| 代码 | `services/export-service.ts`、`routers/exports.ts`、`/context/exports` |
| 边界 | 只导出清单与预览；导出体不落库，分享只存哈希与脱敏备注 |

## 1. 导出内容

| 对象 | 包含 | 不包含 |
| --- | --- | --- |
| 来源 | id、名称、类型、scopes、状态、时间、清洗后的 config、文档路径/哈希/字节/版本数、合计 | 正文、快照密文、keyLocator/keyVersion、credentialId、Cookie |
| 记忆包 | 包元数据、版本状态/内容哈希/统计/发布时间、claim 的 id + hash 列表 | claim 正文、证据 quote、派生来源正文 |

- 路径中的 home 前缀替换为 `~`；邮箱、手机号、API Key 等由 `redact` 规则脱敏。
- 导出包固定 `redaction: "preview-only"`，并附 `integrity: {algorithm:"sha256", hash, bytes}`。
- 导出体只在内存/浏览器中；服务端不保存。

## 2. 分享留痕

- 表 `export_shares`：kind、targetId、exportHash、actor、channel、recipient、note、createdAt。
- 分享时校验 exportHash 为 64 位 SHA-256；recipient/note/channel 入库前脱敏。
- 每次分享额外写一条审计（`export.share:<kind>:<targetId>:<shareId>`）。
- 页面可按对象查询历史分享；收件人、备注只显示脱敏值。

## 3. 验证

| 用例 | 证据 |
| --- | --- |
| 来源导出无正文/密文/密钥 | 单测断言 JSON 不含正文、`cipherText`、`keyLocator` |
| 记忆包只含 claim id/hash | 单测断言 digest 列表，正文不出现 |
| 分享脱敏 | 单测 + 浏览器：邮箱、手机号、`sk-` 均显示 `[REDACTED:*]` |
| 完整性 | 浏览器生成 1162 B 包并显示 SHA-256 |

## 4. 后续

- 可选：对导出 JSON 做本地加密或签名包，并把哈希写入审计而非仅分享记录。
- 分享记录目前不绑定渠道回执；外部发送（邮件/IM）接入后补真实回执与撤销。
- 需要按场景增加导出字段白名单，避免未来模型字段自动进入包。