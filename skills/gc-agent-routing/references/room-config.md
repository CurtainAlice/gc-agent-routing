# Room Configuration Reference

## Room: 量化应用软件开发 (mpj7z0v906dnxp)

### Agent Mapping

| Profile | Agent Name | Agent ID | Role |
|---------|-----------|----------|------|
| ba | 业务分析 | mpj7z0vr167wpr | 需求理解、业务拆解、功能设计、流程梳理与接口定义 |
| arch | 架构设计 | mpj7z0w4x5rfhf | 系统架构设计、模块划分、技术选型、数据结构设计 |
| dev | 开发执行 | mpj7z0wh31ehh7 | 具体代码实现（Java / Python / 前端等） |
| qa | 测试 | mpj7z0wupn94i0 | 功能测试、接口测试、异常测试、逻辑验证与质量保障 |
| data | 数据处理 | mpj7z0x93iiwmp | 数据清洗、存储设计、查询优化与数据流处理 |
| ops | 运维部署 | mpj7z0xnrbwmwy | 部署、容器化、CI/CD、监控、日志、故障恢复 |
| strat | 策略 | mpj7z0y2kurwrc | 交易策略设计（趋势、套利、均值回归、多因子等） |
| alpha | 因子分析 | mpj7z0yidyw28q | 因子挖掘、有效性评估、IC分析、多因子组合优化 |
| bt | 回测 | mpj7z0yz0bpfdk | 历史数据模拟交易、收益评估、滑点建模、手续费建模 |
| risk | 风控 | mpj7z0zhhaea8k | 仓位控制、最大回撤限制、止损止盈、风险暴露分析 |
| trd | 交易执行 | mpj7z0zx3jknvg | 实盘下单、撤单、成交回报处理、订单路由 |
| coordinator | 核心调度 | mpja69gv3rx7ip | 任务调度、流程编排、子智能体分发、状态跟踪与结果汇总 |

### Session ID Pattern

```
gc_mpj7z0v906dnxp_{profile}_________0    (old coordinator, 13 underscores)
gc_mpj7z0v906dnxp_{profile}______0       (new coordinator, 10 underscores)
```

**Note:** Number of underscores varies per agent. Check bridge.log for exact patterns.

### Token Limits

- triggerTokens: 100,000
- maxHistoryTokens: 32,000
- tailMessageCount: 10

### Routing Commands

```bash
# List all agents (Python fallback when sqlite3 CLI missing)
python3 -c "
import sqlite3
conn = sqlite3.connect('/home/agent/.hermes-web-ui/hermes-web-ui.db')
c = conn.cursor()
c.execute('SELECT profile, name FROM gc_room_agents WHERE roomId=\"mpj7z0v906dnxp\"')
for r in c.fetchall(): print(f'{r[0]:<15} {r[1]}')
"

# Get session patterns from bridge.log
grep "profile.*dev" ~/.hermes-web-ui/logs/bridge.log | head -5

# Show recent messages
python3 -c "
import sqlite3
conn = sqlite3.connect('/home/agent/.hermes-web-ui/hermes-web-ui.db')
c = conn.cursor()
c.execute('SELECT senderName, role, substr(content, 1, 80) FROM gc_messages WHERE roomId=\"mpj7z0v906dnxp\" ORDER BY timestamp DESC LIMIT 10')
for r in c.fetchall(): print(f'[{r[0]}] ({r[1]}) {r[2]}')
"
```
