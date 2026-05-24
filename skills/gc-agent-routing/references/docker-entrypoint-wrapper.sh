#!/bin/bash
# docker-entrypoint.sh — Wrapper to auto-start GC Relay watchdog alongside Hermes
#
# Usage:
#   1. Save this to /app/docker-entrypoint.sh on the host
#   2. chmod +x /app/docker-entrypoint.sh
#   3. Update Dockerfile: ENTRYPOINT ["/app/docker-entrypoint.sh"]
#   4. Rebuild: docker build -t hermes-web-ui .
#
# What it does:
#   - Starts gc_relay_boot.sh in background (waits for auth token, then launches watchdog)
#   - Runs the original Hermes server as the main process (exec)
#   - If the watchdog/relay fail, the main server is unaffected

set -e

BOOT_SCRIPT="/app/dist/server/gc_relay_boot.sh"

echo "[entrypoint] Starting GC Relay auto-management in background..."
if [ -x "$BOOT_SCRIPT" ]; then
    nohup bash "$BOOT_SCRIPT" >> /app/dist/server/gc_relay_boot.log 2>&1 &
    echo "[entrypoint] GC Relay watchdog launched (PID: $!)"
else
    echo "[entrypoint] WARNING: $BOOT_SCRIPT not found, skipping relay auto-start"
fi

echo "[entrypoint] Starting Hermes server..."
exec node dist/server/index.js "$@"
