#!/usr/bin/env node
/**
 * gc_relay.js - Group Chat Autonomous Routing Relay
 *
 * Monitors ALL messages in the Hermes Web UI group chat and auto-routes
 * @mentions from any message (including agent responses) to trigger
 * the target agent via user-role message injection.
 *
 * The server only triggers agent routing for role:"user" messages containing
 * @mentions. Agent responses are role:"assistant" and don't trigger routing.
 * This relay bridges that gap by detecting @mentions in ALL messages and
 * re-injecting them as user-role messages.
 *
 * Usage:
 *   node gc_relay.js [options]
 *
 * Options:
 *   --room, -r <roomId>      Room ID (default: mpj7z0v906dnxp)
 *   --dry-run                Log routing actions without actually injecting messages
 *   --daemon                 Run as a background daemon process
 *   --cooldown, -c <ms>      Cooldown between routing the same mention (ms, default: 5000)
 *   --dedup-window, -d <ms>  Dedup window to avoid routing same message twice (ms, default: 30000)
 *   --help, -h               Show this help
 *
 * Agent name to profile mapping:
 *   ba=业务分析, arch=架构设计, dev=开发执行, qa=测试, data=数据处理,
 *   ops=运维部署, strat=策略, alpha=因子分析, bt=回测, risk=风控,
 *   trd=交易执行, coordinator=核心调度
 */

const { io } = require('/app/node_modules/socket.io-client');
const fs = require('fs');
const path = require('path');

// ═══════════════════════════════════════════════════════════════════
// Configuration
// ═══════════════════════════════════════════════════════════════════

const DEFAULT_ROOM = 'mpj7z0v906dnxp';
const SERVER_URL = 'http://127.0.0.1:8648/group-chat';
const TOKEN_FILE = '/home/agent/.hermes-web-ui/.token';
const LOG_FILE = '/app/dist/server/gc_relay.log';
const PID_FILE = '/app/dist/server/gc_relay.pid';

// Agent name to profile mapping
const AGENT_NAMES = {
  'ba': '业务分析',
  'arch': '架构设计',
  'dev': '开发执行',
  'qa': '测试',
  'data': '数据处理',
  'ops': '运维部署',
  'strat': '策略',
  'alpha': '因子分析',
  'bt': '回测',
  'risk': '风控',
  'trd': '交易执行',
  'coordinator': '核心调度'
};

// Build reverse mapping: display name -> profile
const NAME_TO_PROFILE = {};
for (const [profile, name] of Object.entries(AGENT_NAMES)) {
  NAME_TO_PROFILE[name] = profile;
}

// Build list of valid agent names (lowercase) for @mention detection
const VALID_AGENT_NAMES = new Set([
  ...Object.keys(AGENT_NAMES),           // ba, arch, dev, etc.
  ...Object.values(AGENT_NAMES),         // 业务分析, 架构设计, etc.
  'all'                                  // @all broadcasts to everyone
]);

// ═══════════════════════════════════════════════════════════════════
// Logging
// ═══════════════════════════════════════════════════════════════════

class Logger {
  constructor(logFile, verbose = false) {
    this.logFile = logFile;
    this.verbose = verbose;
    this.stream = null;
  }

  init() {
    try {
      const dir = path.dirname(this.logFile);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      this.stream = fs.createWriteStream(this.logFile, { flags: 'a' });
    } catch (err) {
      console.error(`[Logger] Failed to open log file ${this.logFile}:`, err.message);
    }
  }

  _format(level, msg, ...args) {
    const ts = new Date().toISOString();
    const formatted = args.length > 0
      ? `${msg} ${args.map(a => typeof a === 'object' ? JSON.stringify(a) : String(a)).join(' ')}`
      : msg;
    return `[${ts}] [${level}] ${formatted}`;
  }

  info(msg, ...args) {
    const line = this._format('INFO', msg, ...args);
    console.log(line);
    this.stream?.write(line + '\n');
  }

  warn(msg, ...args) {
    const line = this._format('WARN', msg, ...args);
    console.warn(line);
    this.stream?.write(line + '\n');
  }

  error(msg, ...args) {
    const line = this._format('ERROR', msg, ...args);
    console.error(line);
    this.stream?.write(line + '\n');
  }

  debug(msg, ...args) {
    if (this.verbose) {
      const line = this._format('DEBUG', msg, ...args);
      console.log(line);
      this.stream?.write(line + '\n');
    }
  }

  close() {
    this.stream?.end();
    this.stream = null;
  }
}

// ═══════════════════════════════════════════════════════════════════
// Token Management
// ═══════════════════════════════════════════════════════════════════

function getToken() {
  try {
    return fs.readFileSync(TOKEN_FILE, 'utf-8').trim();
  } catch (e) {
    console.error(`Failed to read token from ${TOKEN_FILE}:`, e.message);
    process.exit(1);
  }
}

// ═══════════════════════════════════════════════════════════════════
// Argument Parsing
// ═══════════════════════════════════════════════════════════════════

function parseArgs() {
  const args = process.argv.slice(2);
  const result = {
    room: DEFAULT_ROOM,
    dryRun: false,
    daemon: false,
    cooldown: 5000,
    dedupWindow: 30000,
    verbose: false,
    help: false,
  };

  for (let i = 0; i < args.length; i++) {
    switch (args[i]) {
      case '--room':
      case '-r':
        result.room = args[++i];
        break;
      case '--dry-run':
        result.dryRun = true;
        break;
      case '--daemon':
        result.daemon = true;
        break;
      case '--cooldown':
      case '-c':
        result.cooldown = parseInt(args[++i], 10);
        break;
      case '--dedup-window':
      case '-d':
        result.dedupWindow = parseInt(args[++i], 10);
        break;
      case '--verbose':
      case '-v':
        result.verbose = true;
        break;
      case '--help':
      case '-h':
        result.help = true;
        break;
    }
  }

  return result;
}

function printUsage() {
  console.log(`
GC Relay - Group Chat Autonomous Routing Relay

Monitors all messages and auto-routes @mentions to trigger target agents.

Usage:
  node gc_relay.js [options]

Options:
  --room, -r <roomId>      Room ID (default: ${DEFAULT_ROOM})
  --dry-run                Log routing actions without injecting messages
  --daemon                 Run as a background daemon process
  --cooldown, -c <ms>      Cooldown per agent mention (ms, default: 5000)
  --dedup-window, -d <ms>  Dedup window (ms, default: 30000)
  --verbose, -v            Enable debug logging
  --help, -h               Show this help

Agent profiles:
  ${Object.entries(AGENT_NAMES).map(([p, n]) => `${p.padEnd(12)} -> ${n}`).join('\n  ')}

How it works:
  1. Connects to group chat Socket.IO server
  2. Joins the room
  3. Listens for ALL incoming messages
  4. Parses content for @agent_name patterns
  5. Injects a NEW user-role message to trigger the target agent
  6. Dedup prevents routing the same mention twice
`);
}

// ═══════════════════════════════════════════════════════════════════
// Mention Detection
// ═══════════════════════════════════════════════════════════════════

/**
 * Extract all @mentions from message content.
 * The server's ER function checks: @ + agent name (lowercase)
 * We match: @word where word is a known agent name (case-insensitive)
 *
 * @param {string} content - Message content
 * @returns {Array<{raw: string, profile: string, displayName: string}>}
 */
function extractMentions(content) {
  if (!content || typeof content !== 'string') return [];

  const mentions = [];
  // Match @ followed by word characters (supports both profile names and display names)
  const mentionRegex = /@([a-zA-Z\u4e00-\u9fff\u3400-\u4dbf]+)/g;
  let match;

  while ((match = mentionRegex.exec(content)) !== null) {
    const raw = match[1];
    const lowerRaw = raw.toLowerCase();

    // Check if it's a valid agent name (profile or display name)
    if (VALID_AGENT_NAMES.has(lowerRaw)) {
      // Resolve to profile name
      const profile = NAME_TO_PROFILE[raw] || (AGENT_NAMES[lowerRaw] ? lowerRaw : lowerRaw);
      const displayName = AGENT_NAMES[profile] || raw;

      mentions.push({ raw: `@${raw}`, profile, displayName });
    }
  }

  return mentions;
}

// ═══════════════════════════════════════════════════════════════════
// Dedup & Cooldown
// ═══════════════════════════════════════════════════════════════════

class RoutingTracker {
  constructor(cooldownMs, dedupWindowMs) {
    this.cooldownMs = cooldownMs;
    this.dedupWindowMs = dedupWindowMs;
    // Map: `${messageId}:${agentProfile}` -> timestamp of last routing
    this.lastRouted = new Map();
    // Set of message IDs that have been processed (for dedup)
    this.processedMessages = new Set();
    // Stats
    this.stats = {
      messagesProcessed: 0,
      mentionsDetected: 0,
      routesInjected: 0,
      routesSkippedByCooldown: 0,
      routesSkippedByDedup: 0,
    };
  }

  /**
   * Check if a message has already been processed
   */
  isProcessed(messageId) {
    return this.processedMessages.has(messageId);
  }

  /**
   * Mark a message as processed
   */
  markProcessed(messageId) {
    this.processedMessages.add(messageId);
    // Cleanup old entries periodically
    if (this.processedMessages.size > 10000) {
      // Keep only last 5000 (this is a simple approximation)
      const arr = Array.from(this.processedMessages);
      this.processedMessages = new Set(arr.slice(-5000));
    }
  }

  /**
   * Check if we should route this mention (cooldown check)
   */
  shouldRoute(messageId, agentProfile) {
    const key = `${messageId}:${agentProfile}`;
    const now = Date.now();
    const lastTime = this.lastRouted.get(key);

    if (lastTime && (now - lastTime) < this.cooldownMs) {
      this.stats.routesSkippedByCooldown++;
      return false;
    }

    this.lastRouted.set(key, now);

    // Cleanup old entries
    if (this.lastRouted.size > 5000) {
      for (const [k, t] of this.lastRouted) {
        if (now - t > this.dedupWindowMs * 2) {
          this.lastRouted.delete(k);
        }
      }
    }

    return true;
  }

  getStats() {
    return { ...this.stats };
  }
}

// ═══════════════════════════════════════════════════════════════════
// Relay Logic
// ═══════════════════════════════════════════════════════════════════

class GCRelay {
  constructor(config) {
    this.config = config;
    this.socket = null;
    this.token = getToken();
    this.logger = new Logger(LOG_FILE, config.verbose);
    this.logger.init();
    this.tracker = new RoutingTracker(config.cooldown, config.dedupWindow);
    this.connected = false;
    this.roomData = null;
    this.reconnectAttempts = 0;
    this.maxReconnectAttempts = Infinity;
    this.baseReconnectDelay = 1000;
    this.maxReconnectDelay = 30000;
    this.statsInterval = null;
    this._shuttingDown = false;
  }

  /**
   * Connect to the group chat Socket.IO server
   */
  connect() {
    return new Promise((resolve, reject) => {
      this.logger.info(`Connecting to ${SERVER_URL}...`);

      this.socket = io(SERVER_URL, {
        transports: ['websocket'],
        auth: {
          token: this.token || undefined,
          userId: 'gc_relay_' + Date.now().toString(36),
          name: 'GC Relay',
          description: 'Autonomous routing relay for @mentions',
          source: 'relay'
        },
        reconnection: true,
        reconnectionAttempts: this.maxReconnectAttempts,
        reconnectionDelay: this.baseReconnectDelay,
        reconnectionDelayMax: this.maxReconnectDelay,
        randomizationFactor: 0.5,
        timeout: 15000,
      });

      const timeout = setTimeout(() => {
        this.socket.disconnect();
        reject(new Error('Connection timeout (15s)'));
      }, 16000);

      this.socket.on('connect', () => {
        clearTimeout(timeout);
        this.connected = true;
        this.reconnectAttempts = 0;
        this.logger.info(`Connected! Socket ID: ${this.socket.id}`);

        // Join the room
        this.joinRoom()
          .then((roomData) => {
            this.roomData = roomData;
            this.logger.info(`Joined room ${this.config.room} (${roomData.agents?.length || 0} agents)`);
            resolve({ roomData });
          })
          .catch((err) => {
            this.logger.error(`Failed to join room: ${err.message}`);
            reject(err);
          });
      });

      this.socket.on('connect_error', (err) => {
        clearTimeout(timeout);
        this.reconnectAttempts++;
        const delay = Math.min(
          this.baseReconnectDelay * Math.pow(2, this.reconnectAttempts - 1),
          this.maxReconnectDelay
        );
        this.logger.warn(`Connection error (attempt ${this.reconnectAttempts}): ${err.message}`);
        this.logger.info(`Will retry in ${delay}ms...`);

        if (!this._shuttingDown) {
          setTimeout(() => {
            if (!this._shuttingDown) {
              this.socket.connect();
            }
          }, delay);
        }
      });

      this.socket.on('disconnect', (reason) => {
        this.connected = false;
        this.logger.warn(`Disconnected: ${reason}`);
        if (reason === 'io server disconnect') {
          // Server forced disconnect, reconnect manually
          this.logger.info('Server disconnected, reconnecting...');
          this.socket.connect();
        }
      });

      this.socket.on('reconnect', (attemptNumber) => {
        this.reconnectAttempts = 0;
        this.logger.info(`Reconnected after ${attemptNumber} attempts`);
        // Rejoin room after reconnect
        this.joinRoom().catch(err => {
          this.logger.error(`Failed to rejoin room after reconnect: ${err.message}`);
        });
      });

      this.socket.on('reconnect_attempt', (attemptNumber) => {
        this.logger.debug(`Reconnection attempt ${attemptNumber}...`);
      });

      this.socket.on('reconnect_error', (err) => {
        this.logger.debug(`Reconnection error: ${err.message}`);
      });

      this.socket.on('reconnect_failed', () => {
        this.logger.error('All reconnection attempts failed!');
      });
    });
  }

  /**
   * Join the room
   */
  joinRoom() {
    return new Promise((resolve, reject) => {
      this.socket.emit('join', { roomId: this.config.room }, (resp) => {
        if (resp.error) {
          reject(new Error(resp.error));
          return;
        }
        resolve(resp);
      });

      // Timeout for join response
      setTimeout(() => reject(new Error('Join room timeout')), 10000);
    });
  }

  /**
   * Start listening for messages
   */
  startListening() {
    this.logger.info('Starting message listener...');

    // Listen for incoming messages
    this.socket.on('message', (msg) => {
      this._handleIncomingMessage(msg);
    });

    // Also listen for other relevant events
    this.socket.on('typing', (data) => {
      this.logger.debug(`Typing event from ${data.senderName || data.userId || 'unknown'}`);
    });

    this.socket.on('message.stream.start', (data) => {
      // Agent stream start - we'll catch the final message
      this.logger.debug(`Stream start: ${data.messageId || 'unknown'}`);
    });

    this.socket.on('message.stream.delta', (data) => {
      // Streaming delta - ignore for routing purposes
    });

    this.socket.on('message.stream.end', (data) => {
      // Agent stream end - message is complete, we'll handle it when the full message arrives
      this.logger.debug(`Stream end: ${data.messageId || 'unknown'}`);
    });

    // Listen for member join/leave
    this.socket.on('member.joined', (data) => {
      this.logger.info(`Member joined: ${data.name || data.userId}`);
    });

    this.socket.on('member.left', (data) => {
      this.logger.info(`Member left: ${data.name || data.userId}`);
    });

    // Listen for agent status
    this.socket.on('agent.status', (data) => {
      this.logger.debug(`Agent status: ${data.profile} -> ${data.status}`);
    });

    this.logger.info('Message listener active');
  }

  /**
   * Handle incoming message and detect @mentions
   */
  _handleIncomingMessage(msg) {
    if (!msg || !msg.content) return;

    this.tracker.stats.messagesProcessed++;

    const messageId = msg.id || msg.messageId || '';
    const role = msg.role || '';
    const senderName = msg.senderName || msg.sender_name || '';
    const senderId = msg.senderId || msg.sender_id || '';
    const content = typeof msg.content === 'string' ? msg.content : '';

    // Skip messages without content
    if (!content.trim()) return;

    // Skip tool-role messages (terminal outputs, function results)
    // These contain @mentions from log output, not actual routing intents
    if (role === 'tool') {
      this.logger.debug(`Skipping tool-role message from ${senderName} (${senderId})`);
      return;
    }

    // Skip our own injected messages (prevent infinite loops)
    if (senderId && senderId.startsWith('gc_relay_')) return;
    if (messageId && messageId.startsWith('relay_')) return;

    // Extract @mentions
    const mentions = extractMentions(content);

    if (mentions.length === 0) return;

    this.tracker.stats.mentionsDetected += mentions.length;

    this.logger.info(
      `Message [${role}] from "${senderName}" (${senderId}) contains ${mentions.length} mention(s): ${mentions.map(m => m.raw).join(', ')}`
    );
    this.logger.debug(`Content: "${content.substring(0, 200)}${content.length > 200 ? '...' : ''}"`);

    // Process each mention
    for (const mention of mentions) {
      this._routeMention(msg, mention);
    }
  }

  /**
   * Route a single mention by injecting a user-role message
   */
  _routeMention(originalMsg, mention) {
    const messageId = originalMsg.id || originalMsg.messageId || '';
    const content = typeof originalMsg.content === 'string' ? originalMsg.content : '';

    // Check dedup - have we already processed this exact message?
    const dedupKey = `${messageId}:${mention.profile}`;
    if (this.tracker.isProcessed(dedupKey)) {
      this.tracker.stats.routesSkippedByDedup++;
      this.logger.debug(`Skipping dedup: ${mention.raw} in message ${messageId}`);
      return;
    }

    // Check cooldown
    if (!this.tracker.shouldRoute(messageId, mention.profile)) {
      this.logger.debug(`Cooldown active for ${mention.raw} in message ${messageId}`);
      return;
    }

    // Build the routing message
    // We forward the original content with the @mention intact
    // The server's processMentions will detect it and route to the target agent
    const routeMessage = {
      roomId: this.config.room,
      content: content,
      id: `relay_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      role: 'user',
    };

    this.tracker.stats.routesInjected++;

    if (this.config.dryRun) {
      this.logger.info(
        `[DRY-RUN] Would inject message to trigger ${mention.displayName} (${mention.profile}) ` +
        `for mention ${mention.raw} from ${originalMsg.senderName || 'unknown'}`
      );
      this.logger.debug(`[DRY-RUN] Message: ${JSON.stringify(routeMessage).substring(0, 300)}`);
    } else {
      this.logger.info(
        `Injecting message to trigger ${mention.displayName} (${mention.profile}) ` +
        `for mention ${mention.raw} from ${originalMsg.senderName || 'unknown'}`
      );

      try {
        this.socket.emit('message', routeMessage, (ack) => {
          if (ack?.error) {
            this.logger.error(`Failed to inject message: ${ack.error}`);
          } else {
            this.logger.debug(`Message injected successfully: ${routeMessage.id}`);
            // Mark as processed
            this.tracker.markProcessed(dedupKey);
          }
        });
      } catch (err) {
        this.logger.error(`Error emitting message: ${err.message}`);
      }
    }
  }

  /**
   * Start periodic stats logging
   */
  startStatsLogging(intervalMs = 60000) {
    this.statsInterval = setInterval(() => {
      const stats = this.tracker.getStats();
      this.logger.info(
        `[STATS] processed=${stats.messagesProcessed} ` +
        `mentions=${stats.mentionsDetected} ` +
        `injected=${stats.routesInjected} ` +
        `cooldown_skip=${stats.routesSkippedByCooldown} ` +
        `dedup_skip=${stats.routesSkippedByDedup} ` +
        `connected=${this.connected}`
      );
    }, intervalMs);
  }

  /**
   * Graceful shutdown
   */
  async shutdown() {
    if (this._shuttingDown) return;
    this._shuttingDown = true;

    this.logger.info('Shutting down...');

    if (this.statsInterval) {
      clearInterval(this.statsInterval);
      this.statsInterval = null;
    }

    const finalStats = this.tracker.getStats();
    this.logger.info('Final stats:', JSON.stringify(finalStats));

    if (this.socket) {
      this.socket.disconnect();
      this.socket = null;
    }

    this.connected = false;
    this.logger.close();

    // Remove PID file
    try {
      if (fs.existsSync(PID_FILE)) {
        fs.unlinkSync(PID_FILE);
      }
    } catch {}
  }

  /**
   * Run the relay
   */
  async run() {
    try {
      this.logger.info('═══════════════════════════════════════════════════════════');
      this.logger.info('GC Relay starting up');
      this.logger.info(`Room: ${this.config.room}`);
      this.logger.info(`Dry run: ${this.config.dryRun}`);
      this.logger.info(`Cooldown: ${this.config.cooldown}ms`);
      this.logger.info(`Dedup window: ${this.config.dedupWindow}ms`);
      this.logger.info(`Agent profiles: ${Object.keys(AGENT_NAMES).join(', ')}`);
      this.logger.info('═══════════════════════════════════════════════════════════');

      // Connect
      const { roomData } = await this.connect();

      // Start listening
      this.startListening();

      // Start periodic stats
      this.startStatsLogging(60000);

      this.logger.info('GC Relay is running. Press Ctrl+C to stop.');

      // Write PID file
      try {
        fs.writeFileSync(PID_FILE, process.pid.toString());
      } catch {}

      // Handle shutdown signals
      process.on('SIGINT', () => this.shutdown());
      process.on('SIGTERM', () => this.shutdown());
      process.on('SIGHUP', () => this.shutdown());

      // Keep process alive
      await new Promise((resolve) => {
        // This promise never resolves - the relay runs until killed
        // We just need to keep the event loop alive
      });

    } catch (err) {
      this.logger.error(`Fatal error: ${err.message}`);
      this.logger.error(err.stack);
      await this.shutdown();
      process.exit(1);
    }
  }
}

// ═══════════════════════════════════════════════════════════════════
// Daemon Mode
// ═══════════════════════════════════════════════════════════════════

function daemonize() {
  const { spawn } = require('child_process');

  // Check if already running
  try {
    if (fs.existsSync(PID_FILE)) {
      const oldPid = parseInt(fs.readFileSync(PID_FILE, 'utf-8').trim(), 10);
      try {
        process.kill(oldPid, 0); // Check if process exists
        console.error(`GC Relay already running with PID ${oldPid}`);
        console.error(`To stop: kill ${oldPid}`);
        console.error(`Or remove ${PID_FILE} if the process is dead`);
        process.exit(1);
      } catch {
        // Old process is dead, clean up PID file
        fs.unlinkSync(PID_FILE);
      }
    }
  } catch {}

  // Build args (pass through all except --daemon)
  const args = process.argv.slice(2).filter(a => a !== '--daemon');
  const child = spawn(process.execPath, [__filename, ...args], {
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env },
  });

  child.unref();

  // Capture startup output
  child.stdout?.on('data', (data) => {
    const output = data.toString().trim();
    if (output) console.log(output);
  });

  child.stderr?.on('data', (data) => {
    const output = data.toString().trim();
    if (output) console.error(output);
  });

  // Wait a bit for startup
  setTimeout(() => {
    if (fs.existsSync(PID_FILE)) {
      const pid = fs.readFileSync(PID_FILE, 'utf-8').trim();
      console.log(`GC Relay daemon started with PID ${pid}`);
      console.log(`Log file: ${LOG_FILE}`);
      console.log(`To stop: kill ${pid}`);
      process.exit(0);
    } else {
      console.log('GC Relay daemon started (PID file not yet created)');
      console.log(`Log file: ${LOG_FILE}`);
      process.exit(0);
    }
  }, 2000);
}

// ═══════════════════════════════════════════════════════════════════
// Main
// ═══════════════════════════════════════════════════════════════════

function main() {
  const config = parseArgs();

  if (config.help) {
    printUsage();
    process.exit(0);
  }

  if (config.daemon) {
    daemonize();
    return;
  }

  // Foreground mode
  const relay = new GCRelay(config);
  relay.run();
}

// Run
main();
