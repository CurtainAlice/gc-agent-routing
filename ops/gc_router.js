#!/usr/bin/env node
/**
 * gc_router.js - Group Chat Agent Router
 * 
 * Routes messages to specific agents in the Hermes Web UI group chat
 * by sending messages with @mentions via Socket.IO.
 * 
 * Usage:
 *   node gc_router.js --to <agent> --message <message> [--room <roomId>]
 *   node gc_router.js --list [--room <roomId>]
 *   node gc_router.js --broadcast --message <message> [--room <roomId>]
 */

const { io } = require('/app/node_modules/socket.io-client');
const fs = require('fs');
const path = require('path');

// Configuration
const DEFAULT_ROOM = 'mpj7z0v906dnxp';
const SERVER_URL = 'http://127.0.0.1:8648/group-chat';
const TOKEN_FILE = '/home/agent/.hermes-web-ui/.token';

// Agent name mapping (profile -> display name)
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

// Reverse mapping (display name -> profile)
const NAME_TO_PROFILE = {};
for (const [profile, name] of Object.entries(AGENT_NAMES)) {
  NAME_TO_PROFILE[name] = profile;
}

function getToken() {
  try {
    return fs.readFileSync(TOKEN_FILE, 'utf-8').trim();
  } catch (e) {
    console.error(`Failed to read token from ${TOKEN_FILE}:`, e.message);
    process.exit(1);
  }
}

function parseArgs() {
  const args = process.argv.slice(2);
  const result = {
    action: 'send', // send, list, broadcast
    agent: null,
    message: null,
    room: DEFAULT_ROOM,
    senderName: '核心调度'
  };

  for (let i = 0; i < args.length; i++) {
    switch (args[i]) {
      case '--to':
      case '-t':
        result.agent = args[++i];
        break;
      case '--message':
      case '-m':
        result.message = args[++i];
        break;
      case '--room':
      case '-r':
        result.room = args[++i];
        break;
      case '--list':
      case '-l':
        result.action = 'list';
        break;
      case '--broadcast':
      case '-b':
        result.action = 'broadcast';
        break;
      case '--sender':
      case '-s':
        result.senderName = args[++i];
        break;
      case '--help':
      case '-h':
        printUsage();
        process.exit(0);
    }
  }

  return result;
}

function printUsage() {
  console.log(`
GC Router - Group Chat Agent Router

Usage:
  node gc_router.js --to <agent> --message <message> [options]
  node gc_router.js --list [options]
  node gc_router.js --broadcast --message <message> [options]

Options:
  --to, -t <agent>       Target agent (profile name or display name)
  --message, -m <msg>    Message to send
  --room, -r <roomId>    Room ID (default: ${DEFAULT_ROOM})
  --sender, -s <name>    Sender name (default: 核心调度)
  --list, -l             List all agents in the room
  --broadcast, -b        Send to all agents (uses @all)
  --help, -h             Show this help

Agent profiles:
  ${Object.entries(AGENT_NAMES).map(([p, n]) => `${p.padEnd(12)} -> ${n}`).join('\n  ')}
  `);
}

function connectToRoom(roomId, token) {
  return new Promise((resolve, reject) => {
    const socket = io(SERVER_URL, {
      transports: ['websocket'],
      auth: { token },
      reconnection: false,
      timeout: 10000
    });

    const timeout = setTimeout(() => {
      socket.disconnect();
      reject(new Error('Connection timeout'));
    }, 15000);

    socket.on('connect', () => {
      clearTimeout(timeout);
      socket.emit('join', { roomId }, (resp) => {
        if (resp.error) {
          socket.disconnect();
          reject(new Error(resp.error));
          return;
        }
        resolve({ socket, roomData: resp });
      });
    });

    socket.on('connect_error', (err) => {
      clearTimeout(timeout);
      reject(new Error(`Connection failed: ${err.message}`));
    });
  });
}

function sendMessage(socket, roomId, content, senderName, messageId) {
  return new Promise((resolve, reject) => {
    const msg = {
      roomId,
      content,
      id: messageId || `route_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      role: 'user'
    };

    socket.emit('message', msg, (ack) => {
      if (ack.error) {
        reject(new Error(ack.error));
      } else {
        resolve(ack);
      }
    });
  });
}

function listAgents(roomData) {
  const agents = roomData.agents || [];
  console.log(`\nAgents in room (${agents.length}):`);
  console.log('─'.repeat(60));
  for (const agent of agents) {
    const profile = NAME_TO_PROFILE[agent.name] || agent.profile;
    console.log(`  ${profile.padEnd(12)} | ${agent.name.padEnd(10)} | ${agent.description || 'No description'}`);
  }
  console.log('─'.repeat(60));
}

async function main() {
  const args = parseArgs();
  const token = getToken();

  try {
    const { socket, roomData } = await connectToRoom(args.room, token);

    if (args.action === 'list') {
      listAgents(roomData);
      socket.disconnect();
      return;
    }

    if (!args.message) {
      console.error('Error: --message is required');
      socket.disconnect();
      process.exit(1);
    }

    let content;
    if (args.action === 'broadcast') {
      content = `@all ${args.message}`;
    } else if (args.agent) {
      // Resolve agent name
      let agentName = args.agent;
      if (AGENT_NAMES[args.agent]) {
        agentName = AGENT_NAMES[args.agent];
      }
      content = `@${agentName} ${args.message}`;
    } else {
      console.error('Error: --to or --broadcast is required');
      socket.disconnect();
      process.exit(1);
    }

    const senderPrefix = args.senderName ? `[${args.senderName}]: ` : '';
    const fullContent = `${senderPrefix}${content}`;

    console.log(`Sending to room ${args.room}:`);
    console.log(`  From: ${args.senderName}`);
    console.log(`  Content: ${fullContent}`);

    const ack = await sendMessage(socket, args.room, fullContent, args.senderName);
    console.log(`\nMessage sent successfully! ID: ${ack.id}`);

    // Wait briefly for any immediate responses
    await new Promise(resolve => setTimeout(resolve, 2000));
    socket.disconnect();

  } catch (err) {
    console.error('Error:', err.message);
    process.exit(1);
  }
}

// Export for use as module
module.exports = { connectToRoom, sendMessage, AGENT_NAMES, NAME_TO_PROFILE, getToken };

if (require.main === module) {
  main();
}
