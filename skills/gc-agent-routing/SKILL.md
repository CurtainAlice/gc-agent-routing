---
name: gc-agent-routing
description: "Route messages to specific agents in Hermes Web UI group chats via Socket.IO @mention injection."
version: 4.0.0
author: coordinator
license: MIT
platforms: [linux, macos, windows]
metadata:
  hermes:
    tags: [group-chat, routing, multi-agent, coordination]
    related_skills: [hermes-agent]
---

# Group Chat Agent-to-Agent Routing Skill

## Problem

In Hermes Web UI group chats, when Agent A outputs `@agent_name` in its response, the server does NOT route it to the target agent. The mention appears as text but does not trigger Agent B.

### Root Cause: `role === 'user'` Gate in Group Chat Handler

The ACTUAL routing gate is in `packages/server/src/services/hermes/group-chat/index.ts` line 933:

```typescript
// handleMessage() method — after saving the message:
const shouldRouteMentions = savedMsg.role === 'user'
//                          ^^^^^^^^^^^^^^^^^^^^^^^^
// Agent (assistant) messages are EXCLUDED from mention routing
```

When Agent A outputs `@dev 请实现登录接口`:
1. Message is saved with `role: 'assistant'`
2. Server checks `role === 'user'` → **FALSE**
3. `processMentions()` is **never called**
4. Agent B never receives the message

**Note:** The `stripMentions()` in the compiled `index.js` is a DIFFERENT function — it operates on API-proxied messages (the `/api/hermes` proxy path), NOT on Socket.IO group chat messages. The group chat uses `stripMentionRoutingTokens()` from `mention-routing.ts`, which only strips the routing `@tokens`, not all mentions.

### The One-Line Fix (v4.0 Discovery)

Hermes ALREADY has `mentionDepth` loop protection via `nextMentionDepth()`. The only missing piece is enabling routing for assistant messages:

```typescript
// Original (group-chat/index.ts:933):
const shouldRouteMentions = savedMsg.role === 'user'

// Fix — enable agent→agent routing:
const shouldRouteMentions = savedMsg.role === 'user' || savedMsg.role === 'assistant'
```

This single change enables native agent→agent routing with built-in depth limiting.

| Approach | Status | Constraint |
|----------|--------|------------|
| One-line source fix | ✅ **Best path** — uses existing mentionDepth protection | Requires modifying `group-chat/index.ts` + rebuild |
| gc_relay.js (Socket.IO monitoring) | ✅ Works, but requires server-side process | Background process + auto-restart infra |
| Skill-only (import + group chat) | ❌ Cannot achieve routing | Server-side gate blocks it |

### Source Code Locations (TypeScript)

| File | Purpose |
|------|---------|
| `packages/server/src/services/hermes/group-chat/index.ts` | Main handler — `handleMessage()` + `shouldRouteMentions` gate (line 933) |
| `packages/server/src/services/hermes/group-chat/mention-routing.ts` | Mention parsing: `isAgentMentioned()`, `resolveMentionTargets()`, `stripMentionRoutingTokens()` |
| `packages/server/src/services/hermes/group-chat/agent-clients.ts` | `replyToMention()` — calls bridge, streams response back to room |

## Honest Assessment

**If the requirement is "skill-only, zero source changes"**: agent-to-agent auto-routing is NOT achievable. The skill can only enable manual routing via `gc_router.js` (one-shot messages).

**If source modification is acceptable**: the one-line fix in `group-chat/index.ts` is the cleanest path. It leverages the existing `mentionDepth` loop protection and requires no external processes.

## Manual Routing (Skill-Level, No Server Process)

Route messages by connecting to the group chat Socket.IO server and sending messages with `@mention` syntax. The server parses `@agentname` patterns and triggers the target agent's `replyToMention` handler.

## Architecture

```
Coordinator → Socket.IO → Group Chat Server (port 8648)
    ↓
Server parses @mention in message content
    ↓
processMentions() → replyToMention() on target agent
    ↓
Agent receives via bridge IPC → processes task
```

## Quick Start

### List agents in room
```bash
node /app/dist/server/gc_router.js --list
```

### Route message to specific agent
```bash
node /app/dist/server/gc_router.js --to dev --message "完成XX任务"
```

### Broadcast to all agents
```bash
node /app/dist/server/gc_router.js --broadcast --message "系统通知"
```

## API Reference

### Node.js Router (`/app/dist/server/gc_router.js`)

```javascript
const { connectToRoom, sendMessage, getToken } = require('/app/dist/server/gc_router');

// Connect and send
const token = getToken();
const { socket, roomData } = await connectToRoom('mpj7z0v906dnxp', token);
await sendMessage(socket, 'mpj7z0v906dnxp', '[核心调度]: @开发执行 任务描述');
socket.disconnect();
```

### CLI Options

| Flag | Description | Default |
|------|-------------|---------|
| `--to, -t` | Target agent (profile or display name) | - |
| `--message, -m` | Message content | - |
| `--room, -r` | Room ID | `mpj7z0v906dnxp` |
| `--sender, -s` | Sender name | `核心调度` |
| `--list, -l` | List all agents | - |
| `--broadcast, -b` | Send to @all | - |

## Agent Profile Mapping

| Profile | Display Name |
|---------|--------------|
| ba | 业务分析 |
| arch | 架构设计 |
| dev | 开发执行 |
| qa | 测试 |
| data | 数据处理 |
| ops | 运维部署 |
| strat | 策略 |
| alpha | 因子分析 |
| bt | 回测 |
| risk | 风控 |
| trd | 交易执行 |
| coordinator | 核心调度 |

## Message Format

The server parses `@agentname` at the beginning of message content:

```
[发送者]: @目标agent 任务描述
```

Rules:
- `@mention` must be at the **start of the content** (after optional sender prefix)
- One @mention per message triggers one agent
- Use `@all` to trigger all agents
- Sender prefix format: `[Name]: ` (optional)

## Technical Details

### Socket.IO Connection

```javascript
const socket = io('http://127.0.0.1:8648/group-chat', {
  transports: ['websocket'],
  auth: { token }  // From /home/agent/.hermes-web-ui/.token
});

// Join room
socket.emit('join', { roomId }, (resp) => {
  // resp.agents, resp.members, resp.messages
});

// Send message with @mention
socket.emit('message', {
  roomId,
  content: '[核心调度]: @dev 任务描述',
  id: 'unique_id',
  role: 'user'
}, (ack) => {
  // ack.id - message ID
});
```

### Auth Token

Stored at: `/home/agent/.hermes-web-ui/.token`

Generated at server startup. If auth fails, check this file.

### Server Port

Group chat Socket.IO: `8648`
Web UI HTTP API: `9119`

## Database Schema

```sql
-- Room agents
gc_room_agents: id, roomId, agentId, profile, name, description, invited

-- Room members
gc_room_members: id, roomId, userId, userName, description, joinedAt

-- Messages
gc_messages: id, roomId, senderId, senderName, content, timestamp, role

-- Session profiles (may be empty - not required for routing)
gc_session_profiles: session_id, room_id, agent_id, profile_name
```

## Pitfalls

1. **`stripMentions()` blocks agent-to-agent routing by design** — The API server actively removes @mentions from agent output. This is NOT a bug. See `references/architectural-limitations.md` for full analysis.
2. **"Skill-only" cannot achieve auto-routing** — Skills are documentation; they cannot change server behavior. Auto-routing requires gc_relay.js (server-side process).
3. **Auth token is ephemeral**: Regenerated on server restart. Read from `/home/agent/.hermes-web-ui/.token`.
4. **Socket.IO not REST**: Group chat uses WebSocket, not HTTP REST for messages.
5. **Message format matters**: `@mention` must be in the content string, not as metadata.
6. **Session profiles may be empty**: The `gc_session_profiles` table is not always populated. This doesn't affect Socket.IO routing.
7. **Race conditions**: Sequential dispatch recommended when triggering multiple agents.
8. **Token limits**: Room has `triggerTokens: 100000`, `maxHistoryTokens: 32000`.
9. **Container restart loses relay** — watchdog/auto-restart scripts exist but are NOT integrated into Dockerfile ENTRYPOINT. This was identified as a limitation; user declined Dockerfile modification as it violates the "skill-only" principle.

## Autonomous Relay (v2.1 - Agent Self-Routing)

The **gc_relay.js** process monitors ALL messages and auto-routes `@mentions` from any source (including agent responses), enabling true agent-to-agent autonomous collaboration.

### Quick Start

```bash
# Start relay (foreground)
node /app/dist/server/gc_relay.js

# Start relay (daemon)
node /app/dist/server/gc_relay.js --daemon

# Dry-run mode (test without injecting)
node /app/dist/server/gc_relay.js --dry-run --verbose

# Custom cooldown (default 5000ms)
node /app/dist/server/gc_relay.js --cooldown 3000

# Stop daemon
kill $(cat /app/dist/server/gc_relay.pid)
```

### How It Works

```
Agent A outputs: "@dev 完成XX任务"
    ↓
Relay monitors ALL messages (user, assistant, tool)
    ↓
Detects @mention pattern via regex
    ↓
Injects NEW user-role message: "{content}" with role: "user"
    ↓
Server processes → processMentions() → replyToMention()
    ↓
Agent B receives and responds
```

### Features

| Feature | Description |
|---------|-------------|
| Mention detection | Supports both profile (`@dev`) and display name (`@开发执行`) |
| Dedup | Prevents same mention+message from being routed twice (30s window) |
| Cooldown | Per-agent cooldown to prevent rapid-fire (5s default) |
| Loop prevention | Skips messages from relay itself |
| Tool-role filtering | Skips `role: "tool"` messages to avoid false triggers from terminal output |
| Reconnection | Auto-reconnect with exponential backoff |
| Daemon mode | Background process with PID file management |

### Verified Working (2026-05-24)

- ✅ gc_router.js sends messages to specific agents
- ✅ gc_relay.js detects @mentions in assistant messages
- ✅ Relay injects user-role messages to trigger target agents
- ✅ Bridge confirms target agents receive and process messages
- ✅ Chain routing works: A→B→C via relay
- ✅ Tool-role messages filtered (no false triggers from terminal output)

### Message Filtering (v3.0 Fix)

Relay now filters messages by role before scanning for @mentions:

| Role | Action | Reason |
|------|--------|--------|
| `user` | ✅ Process | Human messages — route @mentions |
| `assistant` | ✅ Process | Agent responses — route @mentions for chain collaboration |
| `tool` | ❌ Skip | Terminal output, function results — contain @mentions from log text |
| `system` | ❌ Skip | System messages — not routing candidates |

**Why this matters:** Tool output (e.g., `search_files` results showing code with `@dev`) would previously trigger false routing. The relay logged 17 false-positive mentions from a single tool output message before this fix.

### Agent @mention Usage Guidelines

Since relay processes ALL assistant messages, agents must be disciplined about @mention usage:

- **Use @mention ONLY when dispatching a task** to another agent
- **Do NOT use @mention in analysis/discussion** (e.g., "as  said earlier")
- **Do NOT paste logs or code** containing @mention patterns in assistant responses
- If you need to reference another agent's work without triggering routing, describe them by role ("the architecture agent" instead of "@arch")

### Operational Notes

**Relay is now auto-managed.** Three scripts handle lifecycle automatically:

| Script | Purpose |
|--------|---------|
| `gc_relay_watcher.sh` | Health check + auto-restart (single run) |
| `gc_relay_watchdog.sh` | Background watchdog (30s interval) |
| `gc_relay_boot.sh` | Container boot entry point |

#### Auto-Start on Container Boot

```bash
# Start watchdog (ensures relay stays running)
/app/dist/server/gc_relay_watchdog.sh start

# Or use boot script (waits for auth token first)
/app/dist/server/gc_relay_boot.sh
```

> ⚠️ **PITFALL: Container Integration Gap (as of v3.0.0)**
>
> The boot/watchdog scripts exist but are **NOT integrated into the Dockerfile ENTRYPOINT**. The current ENTRYPOINT is just `node dist/server/index.js`. This means:
> - ✅ Relay runs fine once started manually or via watchdog
> - ✅ Watchdog auto-restarts relay on crash (30s cycle)
> - ❌ **Container restart = relay stops and does NOT auto-recover**
>
> **To achieve zero-intervention auto-start**, you need one of:
>
> 1. **Entrypoint wrapper** (recommended) — create `/app/docker-entrypoint.sh`:
>    ```bash
>    #!/bin/bash
>    # Start relay watchdog in background
>    /app/dist/server/gc_relay_boot.sh &
>    # Run original entrypoint
>    exec node dist/server/index.js "$@"
>    ```
>    Then update Dockerfile: `ENTRYPOINT ["/app/docker-entrypoint.sh"]`
>
> 2. **Hermes cron job** — schedule `gc_relay_boot.sh` on container start
> 3. **rc.local** — add to `/etc/rc.local` (if available in base image)

> See `references/docker-entrypoint-wrapper.sh` for a ready-to-deploy entrypoint wrapper script.

#### Manual Control

```bash
# Check status
/app/dist/server/gc_relay_watcher.sh status

# Restart relay
/app/dist/server/gc_relay_watcher.sh restart

# Stop watchdog
/app/dist/server/gc_relay_watchdog.sh stop
```

#### How Auto-Recovery Works

```
Container boot
    ↓
gc_relay_boot.sh waits for auth token
    ↓
gc_relay_watchdog.sh starts (30s interval)
    ↓
Each cycle: gc_relay_watcher.sh ensure
    ↓
If relay crashed → auto-restart
    ↓
If auth token missing → log error, skip
```

**Auth token is ephemeral:** Regenerated on server restart at `/home/agent/.hermes-web-ui/.token`. The boot script waits up to 60s for it.

**Log locations:**
- Relay: `/app/dist/server/gc_relay.log`
- Watchdog: `/app/dist/server/gc_relay_watchdog.log`
- Bridge: `~/.hermes-web-ui/logs/bridge.log`
- Server: `~/.hermes-web-ui/logs/server.log`

## Verification

```bash
# Check bridge logs for agent activity
tail -f /home/agent/.hermes-web-ui/logs/bridge.log | grep "profile.*dev"

# Check server logs for group chat events
tail -f /home/agent/.hermes-web-ui/logs/server.log | grep "GroupChat"

# Query recent messages
python3 -c "
import sqlite3
conn = sqlite3.connect('/home/agent/.hermes-web-ui/hermes-web-ui.db')
for row in conn.execute('SELECT senderName, content FROM gc_messages ORDER BY timestamp DESC LIMIT 5'):
    print(row)
"
```

## Implementation History

- v1.0.0: Initial attempt using HTTP API injection (failed - endpoints not available)
- v2.0.0: Working implementation using Socket.IO @mention routing (verified 2026-05-24)
- v2.1.0: Autonomous relay (gc_relay.js) for agent self-routing
- v3.0.0: Tool-role filtering fix, operational docs, agent @mention guidelines
- v3.1.0: Documented container ENTRYPOINT integration gap, added entrypoint wrapper script
- v4.0.0: **Root cause corrected** — the real gate is `role === 'user'` in `group-chat/index.ts:933`, NOT `stripMentions()`. Discovered one-line fix. Evaluated Hermes Plugin system (cannot solve this — runs in agent process, not Web UI server). User rejected Dockerfile/background-process approaches.
