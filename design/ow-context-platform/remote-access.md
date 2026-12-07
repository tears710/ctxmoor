# 远端可达性：隧道 + 个人令牌

| 项 | 内容 |
| --- | --- |
| 状态 | 已实现（2026-12-07）：控制台远程模式、Bearer 个人令牌、CORS 授权头 |
| 目标 | 已部署的控制台可访问本机 daemon，不依赖 Cookie、不暴露匿名入口 |
| 代码 | `daemon-client.ts` 远程模式、`/context/remote`、daemon CORS `authorization` |
| 边界 | 隧道进程由用户运行（cloudflared/frp 等），ctxmoor 不代管隧道账号 |

## 1. 连接模型

```text
浏览器（已部署控制台）
  └─ https 隧道 URL ──► 隧道客户端 ──► 127.0.0.1:8788 daemon
       Authorization: Bearer ctxmcp_live_…
       credentials: omit（不发送 Cookie）
```

- daemon 继续只监听 loopback；公网暴露面由用户选择的隧道承担。
- 鉴权走个人 MCP 令牌（治理作用域），每次请求服务端哈希校验、可撤销、有有效期。
- 远程模式不发送浏览器 Cookie；401 时提示重新创建令牌，不跳登录页。

## 2. 配置步骤

| 步骤 | 操作 |
| --- | --- |
| 1 | 本机启动隧道：`cloudflared tunnel --url http://127.0.0.1:8788`（或 frp） |
| 2 | daemon 环境加入部署站点与隧道主机：`CTXMOOR_DAEMON_ALLOWED_ORIGINS=https://console.example.com`、`CTXMOOR_DAEMON_ALLOWED_HOSTS=ctxmoor-xxx.trycloudflare.com` |
| 3 | 控制台「令牌管理」创建 **govern** 作用域个人令牌 |
| 4 | 打开「个人中心 → 远程连接」，填入 https 隧道地址与令牌，测试并保存 |
| 5 | 需要回到本地时点「清除远程连接」 |

- 远程地址默认必须 https；仅 `127.0.0.1/localhost` 允许 http 便于联调。
- 令牌保存在浏览器 localStorage（键 `ctxmoor-remote`），远程请求 `credentials: omit`。
- 连接测试调用 `owner.status`，失败时提示检查令牌作用域、daemon 来源白名单与隧道连通性。

## 3. 安全边界

| 已做 | 未做 |
| --- | --- |
| Bearer 令牌哈希校验、作用域、过期与撤销 | 浏览器 XSS 可读取 localStorage 中的令牌 |
| https 强制（回环除外） | 隧道进程的账号、域名与访问策略由用户负责 |
| CORS 仅回显白名单/回环来源，新增 `authorization` 头 | 多用户共享控制台未支持；令牌等价于 owner 会话 |
| 远程模式不携带 Cookie | 未内置隧道客户端或自动重连 |

建议：令牌只授予必要的 govern 作用域，定期轮换；共用电脑不要保存远程连接。

## 4. 验证

| 用例 | 证据 |
| --- | --- |
| 远程模式读取 | 浏览器保存本地回环地址 + govern 令牌后，来源页在 `credentials: omit` 下正常加载 |
| 清除恢复 | 清除 localStorage 后回到本地代理模式 |
| 无效令牌 | 401 提示重新创建令牌，不跳转登录 |
| CORS | daemon 预检允许 `authorization` 请求头 |
| 隧道主机 | `CTXMOOR_DAEMON_ALLOWED_HOSTS` 内的隧道 Host 通过；未登记 Host 返回 403 |

## 5. 后续

- 可选内置 `cloudflared` 启停与二维码式一次性连接。
- 远程分享访问（临时只读链接）需要独立的一次性令牌与更细的作用域。
- 多用户/团队远程需要把 owner 模型升级为成员与角色。