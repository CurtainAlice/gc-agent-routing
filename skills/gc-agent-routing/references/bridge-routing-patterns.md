# Bridge Routing Patterns (from actual bridge.log analysis)

## Session ID Patterns

```
gc_mpj7z0v906dnxp_coordinator_________0    (old coordinator, 13 underscores + suffix)
gc_mpj7z0v906dnxp_coordinator______0       (new coordinator, 10 underscores + suffix)
gc_mpj7z0v906dnxp_dev______0               (dev agent)
gc_mpj7z0v906dnxp_ba______0                (business analyst)
```

**Pattern:** `gc_{roomId}_{profile}_{underscores}0`
**Variable:** Number of underscores varies — don't hardcode, query bridge.log

## Bridge Request Format

```json
{
  "endpoint": "ipc:///tmp/hermes-agent-bridge.sock",
  "timeoutMs": 120000,
  "runtime": {
    "profile": "dev",
    "cwd": "/app",
    "profile_dir": "/home/agent/.hermes/profiles/dev",
    "config_path": "/home/agent/.hermes/profiles/dev/config.yaml"
  },
  "request": {
    "action": "chat",
    "session_id": "gc_mpj7z0v906dnxp_dev______0",
    "profile": "dev",
    "conversation_history_count": 56,
    "message_chars": 51
  }
}
```

## Bridge Response Format

```json
{
  "level": 30,
  "time": 1779596712575,
  "pid": 7,
  "durationMs": 62,
  "runtime": { "profile": "dev", ... },
  "response": {
    "ok": true,
    "session_id": "gc_mpj7z0v906dnxp_dev______0",
    "run_id": "d443e2ac7ade4418b97056a4f840bca5",
    "status": "running"
  },
  "msg": "[agent-bridge-client] response"
}
```

## Context Estimation (from server.log)

```json
{
  "roomId": "mpj7z0v906dnxp",
  "agentName": "开发执行",
  "profile": "dev",
  "sessionId": "gc_mpj7z0v906dnxp_dev______0",
  "messages": 56,
  "toolCount": 27,
  "systemPromptChars": 16020,
  "fixedContextTokens": 14226,
  "fullContextTokens": 28398,
  "phase": "build",
  "source": "bridge",
  "msg": "[GroupChat] full context estimate"
}
```

## Key Observations

1. **Bridge uses IPC socket** at `/tmp/hermes-agent-bridge.sock`
2. **Timeout is 120000ms** (2 minutes) per request
3. **Each agent runs in its own profile directory** with separate config
4. **Conversation history is shared** across agents in the same room
5. **Context estimation happens twice**: "build" phase (with tools) and "final" phase
6. **Message count** includes all messages in the room history (shared context)

## Agent Profile Mapping (Room: mpj7z0v906dnxp)

| Profile | Agent ID | Session Pattern |
|---------|----------|-----------------|
| ba | mpj7z0vr167wpr | gc_mpj7z0v906dnxp_ba______0 |
| arch | mpj7z0w4x5rfhf | gc_mpj7z0v906dnxp_arch______0 |
| dev | mpj7z0wh31ehh7 | gc_mpj7z0v906dnxp_dev______0 |
| qa | mpj7z0wupn94i0 | gc_mpj7z0v906dnxp_qa______0 |
| data | mpj7z0x93iiwmp | gc_mpj7z0v906dnxp_data______0 |
| ops | mpj7z0xnrbwmwy | gc_mpj7z0v906dnxp_ops______0 |
| strat | mpj7z0y2kurwrc | gc_mpj7z0v906dnxp_strat______0 |
| alpha | mpj7z0yidyw28q | gc_mpj7z0v906dnxp_alpha______0 |
| bt | mpj7z0yz0bpfdk | gc_mpj7z0v906dnxp_bt______0 |
| risk | mpj7z0zhhaea8k | gc_mpj7z0v906dnxp_risk______0 |
| trd | mpj7z0zx3jknvg | gc_mpj7z0v906dnxp_trd______0 |
| coordinator | mpja69gv3rx7ip | gc_mpj7z0v906dnxp_coordinator______0 |
