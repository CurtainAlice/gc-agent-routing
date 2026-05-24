#!/usr/bin/env python3
"""
gc_router.py - Group Chat Agent Router (Python wrapper)

Routes messages to specific agents in Hermes Web UI group chats
by invoking the Node.js gc_router.js script.

Usage:
    python3 gc_router.py --to dev --message "完成XX任务"
    python3 gc_router.py --list
    python3 gc_router.py --broadcast --message "系统通知"
"""

import argparse
import json
import subprocess
import sys
import os

ROUTER_JS = "/app/dist/server/gc_router.js"

def run_router(args):
    """Run the Node.js router script."""
    cmd = ["node", ROUTER_JS] + args
    result = subprocess.run(cmd, capture_output=True, text=True, timeout=30)
    if result.returncode != 0:
        print(f"Error: {result.stderr}", file=sys.stderr)
        sys.exit(1)
    print(result.stdout)
    return result.stdout

def main():
    parser = argparse.ArgumentParser(description="Group Chat Agent Router")
    parser.add_argument("--to", "-t", help="Target agent (profile or display name)")
    parser.add_argument("--message", "-m", help="Message to send")
    parser.add_argument("--room", "-r", default="mpj7z0v906dnxp", help="Room ID")
    parser.add_argument("--sender", "-s", default="核心调度", help="Sender name")
    parser.add_argument("--list", "-l", action="store_true", help="List agents")
    parser.add_argument("--broadcast", "-b", action="store_true", help="Broadcast to all")
    
    args = parser.parse_args()
    
    router_args = []
    if args.list:
        router_args.append("--list")
    else:
        if not args.message:
            parser.error("--message is required")
        router_args.extend(["--message", args.message])
        if args.broadcast:
            router_args.append("--broadcast")
        elif args.to:
            router_args.extend(["--to", args.to])
        else:
            parser.error("--to or --broadcast is required")
    
    router_args.extend(["--room", args.room])
    router_args.extend(["--sender", args.sender])
    
    run_router(router_args)

if __name__ == "__main__":
    main()
