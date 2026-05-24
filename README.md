# gc-agent-routing

Hermes Agent 群聊跨 Agent 自主路由 Skill v4.0.0

## 概述

本 Skill 解决 Hermes Agent 群聊系统中 Agent 之间无法自主互相 @调用 的核心问题。

**根因**：`group-chat/index.ts:933` 的 `role === 'user'` 条件阻止 assistant 消息触发 `processMentions()`，导致 Agent 回复中写出 `@其他Agent` 时不会被路由。

## 目录结构

```
gc-agent-routing/
├── README.md
├── skills/gc-agent-routing/
│   ├── SKILL.md                    # 主 Skill 文档 (v4.0.0)
│   ├── references/
│   │   ├── architectural-limitations.md   # 架构限制分析
│   │   ├── bridge-routing-patterns.md     # 中继路由模式
│   │   ├── docker-entrypoint-wrapper.sh   # Docker 入口包装器
│   │   └── room-config.md                 # 群聊房间配置
│   └── scripts/
│       └── gc_router.py            # Python 中继路由脚本
└── ops/
    ├── gc_relay.js                 # Node.js Socket.IO 中继（生产方案）
    ├── gc_relay_boot.sh            # 容器启动入口
    ├── gc_relay_watcher.sh         # 健康检查+自动重启
    ├── gc_relay_watchdog.sh        # 后台守护进程
    ├── gc_router.js                # Node.js 路由脚本
    └── gc_router.py                # Python 路由脚本
```

## 解决方案

### 方案 1：一行源码修改（推荐）

修改 `packages/server/src/services/hermes/group-chat/index.ts:933`：

```diff
- role === 'user'
+ (savedMsg.role === 'user' || savedMsg.role === 'assistant')
```

配合已有的 `mentionDepth` 防循环机制，即可启用 Agent 间路由。

### 方案 2：中继服务（无需改源码）

部署 `gc_relay.js` 作为 Socket.IO 客户端，监听群聊消息并转发。

## 快速开始

### 作为 Hermes Skill 导入

```bash
cp -r skills/gc-agent-routing ~/.hermes/profiles/<your-profile>/skills/hermes-agent/
```

### 部署中继服务

```bash
# 安装依赖
cd ops && npm install socket.io-client

# 启动中继
bash gc_relay_boot.sh
```

## 相关文件

- 源码关键位置：`packages/server/src/services/hermes/group-chat/index.ts:933`
- Mention 解析：`packages/server/src/services/hermes/group-chat/mention-routing.ts`
- Agent 回复处理：`packages/server/src/services/hermes/group-chat/agent-clients.ts`
