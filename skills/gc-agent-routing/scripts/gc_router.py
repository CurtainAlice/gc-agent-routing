#!/usr/bin/env python3
"""
Group Chat Agent Router

Routes messages between agents in Hermes Web UI group chats by injecting
user messages into target agent sessions via the Web UI API.

Usage:
    python3 gc_router.py --room mpj7z0v906dnxp --to dev --message "完成用户登录接口"
    python3 gc_router.py --room mpj7z0v906dnxp --list
"""

import sqlite3
import json
import time
import sys
import os
import argparse
from pathlib import Path

DB_PATH = os.environ.get(
    "HERMES_WEB_UI_DB",
    "/home/agent/.hermes-web-ui/hermes-web-ui.db"
)

def get_db():
    """Connect to the Web UI database."""
    if not os.path.exists(DB_PATH):
        print(f"Error: Database not found at {DB_PATH}", file=sys.stderr)
        sys.exit(1)
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn

def list_agents(room_id: str):
    """List all agents in a room."""
    conn = get_db()
    c = conn.cursor()
    c.execute(
        "SELECT profile, name, description, agentId FROM gc_room_agents WHERE roomId=?",
        (room_id,)
    )
    agents = c.fetchall()
    conn.close()
    
    if not agents:
        print(f"No agents found in room {room_id}")
        return
    
    print(f"Agents in room {room_id}:")
    print(f"{'Profile':<15} {'Name':<20} {'Description'}")
    print("-" * 70)
    for a in agents:
        print(f"{a['profile']:<15} {a['name']:<20} {a['description']}")

def get_agent_session(room_id: str, profile: str):
    """Get the session ID for an agent in a room.
    
    Falls back to constructing the session ID from the known pattern
    if gc_session_profiles is empty.
    """
    conn = get_db()
    c = conn.cursor()
    
    # Find agent
    c.execute(
        "SELECT agentId, name FROM gc_room_agents WHERE roomId=? AND profile=?",
        (room_id, profile)
    )
    agent = c.fetchone()
    if not agent:
        conn.close()
        return None, None, f"Agent '{profile}' not found in room {room_id}"
    
    agent_id = agent['agentId']
    agent_name = agent['name']
    
    # Try gc_session_profiles first
    c.execute(
        "SELECT session_id FROM gc_session_profiles WHERE room_id=? AND agent_id=?",
        (room_id, agent_id)
    )
    session = c.fetchone()
    conn.close()
    
    if session:
        return session['session_id'], agent_name, None
    
    # Fallback: construct from known pattern (may need suffix adjustment)
    # Pattern: gc_{roomId}_{profile}_________0 or gc_{roomId}_{profile}______0
    # This is a guess — actual suffix comes from bridge.log
    constructed_id = f"gc_{room_id}_{profile}______0"
    return constructed_id, agent_name, None

def inject_message(room_id: str, profile: str, message: str):
    """Inject a user message into an agent's group chat session."""
    agent_id, agent_name, error = get_agent_session(room_id, profile)
    if error:
        return {"error": error}
    
    timestamp = int(time.time() * 1000)
    
    # Insert message into gc_messages
    conn = get_db()
    c = conn.cursor()
    
    msg_id = f"gcmsg_{room_id}_{profile}_{timestamp}_injected"
    
    c.execute(
        """INSERT INTO gc_messages 
           (id, roomId, senderId, senderName, content, timestamp, role)
           VALUES (?, ?, ?, ?, ?, ?, 'user')""",
        (msg_id, room_id, agent_id, agent_name, message, timestamp)
    )
    conn.commit()
    conn.close()
    
    return {
        "success": True,
        "message_id": msg_id,
        "agent_name": agent_name,
        "profile": profile,
        "content": message
    }

def get_recent_messages(room_id: str, limit: int = 10):
    """Get recent messages in a room."""
    conn = get_db()
    c = conn.cursor()
    c.execute(
        """SELECT senderName, role, content, timestamp 
           FROM gc_messages 
           WHERE roomId=? 
           ORDER BY timestamp DESC 
           LIMIT ?""",
        (room_id, limit)
    )
    messages = c.fetchall()
    conn.close()
    
    print(f"Recent messages in room {room_id}:")
    for m in reversed(messages):
        role_icon = "🤖" if m['role'] == 'assistant' else "👤"
        content = m['content'][:100] + "..." if len(m['content']) > 100 else m['content']
        print(f"  {role_icon} [{m['senderName']}] {content}")

def main():
    parser = argparse.ArgumentParser(description="Group Chat Agent Router")
    parser.add_argument("--room", "-r", required=True, help="Room ID")
    parser.add_argument("--to", "-t", help="Target agent profile")
    parser.add_argument("--message", "-m", help="Message to send")
    parser.add_argument("--list", "-l", action="store_true", help="List agents in room")
    parser.add_argument("--history", action="store_true", help="Show recent messages")
    parser.add_argument("--limit", type=int, default=10, help="Number of messages to show")
    
    args = parser.parse_args()
    
    if args.list:
        list_agents(args.room)
    elif args.history:
        get_recent_messages(args.room, args.limit)
    elif args.to and args.message:
        result = inject_message(args.room, args.to, args.message)
        print(json.dumps(result, indent=2, ensure_ascii=False))
    else:
        parser.print_help()

if __name__ == "__main__":
    main()
