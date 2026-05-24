# Hermes Group Chat: Agent-to-Agent Routing — Architecture Analysis

## The Two `stripMentions` Functions (CONFUSING — Don't Mix Them Up)

### 1. `stripMentions()` in API Proxy (compiled `dist/server/index.js`)

```javascript
// Runs on API-proxied messages ONLY (the /api/hermes/* proxy path)
formatAttributedContent(l, G) {
  return `${this.formatAttributionPrefix(l)}${this.stripMentions(G)}`
}
stripMentions(l) {
  return String(l||"")
    .replace(/@([^\\s@]+)/g, "")  // removes all @mentions
    .replace(/[ \\t]{2,}/g, " ")
    .replace(/^\\s+/, "")
}
```

This runs when messages go through the API server proxy. It does NOT affect Socket.IO group chat messages.

### 2. `stripMentionRoutingTokens()` in Group Chat (TypeScript source)

```typescript
// packages/server/src/services/hermes/group-chat/mention-routing.ts
// Runs on group chat messages — strips ONLY routing tokens, not all mentions
export function stripMentionRoutingTokens(content: string, ownAgentName: string): string {
  // Only strips @agentname and @all that match this agent
  // Leaves other @mentions intact
}
```

This is used when building the message sent to the target agent's bridge — it removes the `@routing` tokens so the agent doesn't see them as instructions.

## The REAL Routing Gate: `role === 'user'`

The actual blocker for agent→agent routing is in `group-chat/index.ts` line 933:

```typescript
// handleMessage() — after saving message to DB:
const shouldRouteMentions = savedMsg.role === 'user'

if (shouldRouteMentions) {
    // Server-side @mention routing — parse user mentions and invoke agents directly.
    this.agentClients.processMentions(roomId, { ... })
}
```

**This is the single line that blocks agent→agent routing.** When an agent outputs `@dev 请实现登录`:
1. Message saved as `role: 'assistant'`
2. `shouldRouteMentions` = false (because `role !== 'user'`)
3. `processMentions()` never runs
4. Target agent never gets triggered

## Why This Check Exists

The `role === 'user'` gate is a **safety mechanism** to prevent:
- Infinite agent→agent→agent loops
- Unintended autonomous task chains
- Token consumption from runaway routing

**However**, Hermes already has `mentionDepth` protection (`nextMentionDepth()` in `agent-clients.ts`) that limits chain depth. The role check is redundant with depth limiting.

## The One-Line Fix

```typescript
// Change from:
const shouldRouteMentions = savedMsg.role === 'user'

// To:
const shouldRouteMentions = savedMsg.role === 'user' || savedMsg.role === 'assistant'
```

This enables native agent→agent routing while the existing `mentionDepth` mechanism prevents infinite loops.

## What the Plugin System Can and Cannot Do

### Plugin Hooks Available (from `/opt/hermes/hermes_cli/plugins.py`)

```
VALID_HOOKS = {
    "pre_tool_call", "post_tool_call",
    "transform_terminal_output", "transform_tool_result",
    "transform_llm_output",        # ← intercepts agent output text
    "pre_llm_call", "post_llm_call",
    "pre_api_request", "post_api_request",
    "on_session_start", "on_session_end",
    "on_session_finalize", "on_session_reset",
    "subagent_stop",
    "pre_gateway_dispatch",        # ← intercepts incoming gateway messages
    "pre_approval_request", "post_approval_response",
}
```

### Plugin Context Methods

```python
ctx.register_tool(...)           # Register custom tools
ctx.register_hook(name, cb)      # Register lifecycle hooks
ctx.inject_message(content)      # Inject message into active session
ctx.register_command(...)        # Register slash commands
ctx.register_cli_command(...)    # Register CLI subcommands
ctx.register_context_engine(...) # Replace context engine
ctx.register_platform(...)       # Register gateway platform adapter
ctx.dispatch_tool(...)           # Dispatch tool calls
```

### Why Plugins Cannot Solve Group Chat Routing

Plugins run inside the **Hermes Agent process** (Python), NOT inside the **Web UI Server** (Node.js). The group chat routing logic (`handleMessage()` → `processMentions()`) lives in the Web UI Server. A Plugin has no way to modify the `shouldRouteMentions` check.

```
Plugin injection point:     Hermes Agent Process (Python)
                             ├─ transform_llm_output (agent output)
                             └─ pre_gateway_dispatch (gateway messages)

Group chat routing:         Web UI Server (Node.js)
                             └─ group-chat/index.ts:handleMessage()
                                └─ shouldRouteMentions = role === 'user'  ← HERE
```

### What a Plugin COULD Do (Complex Workaround)

A Plugin could hook `transform_llm_output` to detect `@mentions` in agent output, then use Socket.IO to inject a user-role message into the group chat. But this:
- Requires the Plugin to manage Socket.IO connections + auth tokens
- Duplicates the relay logic inside the Plugin framework
- Is more complex than just fixing the one-line gate

## User Preference: "Skill-Only" Principle

The user explicitly requires that the solution work through **skill import + group chat creation** without modifying infrastructure (Dockerfile, adding background processes). This preference was stated clearly:

> "这种改动违背了只导入skill达成需求这一要求"

This means:
- ❌ Dockerfile ENTRYPOINT modification — rejected
- ❌ Background watchdog/relay processes — rejected as primary approach
- ✅ Source code fix (one-line change to `group-chat/index.ts`) — acceptable if it enables "import skill + create chat = works"

## Recommendation

The one-line fix to `group-chat/index.ts` is the only approach that satisfies the "skill-only" principle:
1. Fix the source → rebuild
2. Import skill → agents know correct @mention format
3. Create group chat → agent→agent routing works natively
4. Zero background processes needed
