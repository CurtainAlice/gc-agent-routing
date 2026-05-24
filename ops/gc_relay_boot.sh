#!/bin/bash
# gc_relay_boot.sh - Auto-start gc_relay watchdog on container boot
#
# This script should be added to the container's startup sequence.
# It starts the watchdog which ensures gc_relay stays running.
#
# To add to startup:
#   Method 1: Add to /etc/rc.local (if available)
#   Method 2: Run via hermes cron job
#   Method 3: Add to Dockerfile CMD
#
# Usage:
#   /app/dist/server/gc_relay_boot.sh

WATCHDOG="/app/dist/server/gc_relay_watchdog.sh"
RELAY="/app/dist/server/gc_relay_watcher.sh"

echo "[gc_relay_boot] Starting GC Relay auto-management..."

# Wait for web UI server to be ready (auth token)
WAIT_MAX=60
WAIT_COUNT=0
TOKEN_FILE="/home/agent/.hermes-web-ui/.token"

while [ ! -f "$TOKEN_FILE" ] && [ $WAIT_COUNT -lt $WAIT_MAX ]; do
    echo "[gc_relay_boot] Waiting for auth token... ($WAIT_COUNT/$WAIT_MAX)"
    sleep 2
    WAIT_COUNT=$((WAIT_COUNT + 2))
done

if [ ! -f "$TOKEN_FILE" ]; then
    echo "[gc_relay_boot] WARNING: Auth token not found after ${WAIT_MAX}s, starting anyway"
fi

# Start watchdog (which also ensures relay is running)
bash "$WATCHDOG" start

echo "[gc_relay_boot] Done. GC Relay watchdog is managing relay lifecycle."
