#!/bin/bash
# gc_relay_watchdog.sh - Background watchdog for gc_relay
#
# Starts gc_relay_watcher.sh in watch mode with logging.
# Designed to be started once at server boot and run persistently.
#
# Usage:
#   ./gc_relay_watchdog.sh start     # Start watchdog + relay
#   ./gc_relay_watchdog.sh stop      # Stop watchdog
#   ./gc_relay_watchdog.sh status    # Check watchdog status
#
# The watchdog:
# 1. Ensures gc_relay is running (auto-restart if crashed)
# 2. Monitors every 30 seconds
# 3. Logs health checks to gc_relay_watchdog.log

set -euo pipefail

WATCHER="/app/dist/server/gc_relay_watcher.sh"
LOG="/app/dist/server/gc_relay_watchdog.log"
PID_FILE="/app/dist/server/gc_relay_watchdog.pid"

start_watchdog() {
    if [ -f "$PID_FILE" ]; then
        local pid
        pid=$(cat "$PID_FILE" 2>/dev/null | tr -d '[:space:]')
        if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
            echo "[watchdog] Already running (PID: $pid)"
            return 0
        fi
        rm -f "$PID_FILE"
    fi

    echo "[watchdog] Starting watchdog + relay..."

    # First ensure relay is running
    bash "$WATCHER" ensure

    # Start watchdog loop in background
    nohup bash -c '
        INTERVAL=30
        WATCHER="/app/dist/server/gc_relay_watcher.sh"
        LOG="/app/dist/server/gc_relay_watchdog.log"
        while true; do
            if ! bash "$WATCHER" ensure 2>/dev/null; then
                echo "[$(date -Iseconds)] [watchdog] relay restart attempted" >> "$LOG"
            fi
            sleep $INTERVAL
        done
    ' >> "$LOG" 2>&1 &

    local watchdog_pid=$!
    echo "$watchdog_pid" > "$PID_FILE"
    echo "[watchdog] Watchdog started (PID: $watchdog_pid)"
    echo "[watchdog] Log: $LOG"
}

stop_watchdog() {
    if [ -f "$PID_FILE" ]; then
        local pid
        pid=$(cat "$PID_FILE" 2>/dev/null | tr -d '[:space:]')
        if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
            kill -TERM "$pid" 2>/dev/null || true
            echo "[watchdog] Stopped (PID: $pid)"
        fi
        rm -f "$PID_FILE"
    else
        echo "[watchdog] Not running"
    fi
}

status_watchdog() {
    if [ -f "$PID_FILE" ]; then
        local pid
        pid=$(cat "$PID_FILE" 2>/dev/null | tr -d '[:space:]')
        if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
            echo "[watchdog] RUNNING (PID: $pid)"
            echo "[watchdog] Log tail:"
            tail -5 "$LOG" 2>/dev/null | sed 's/^/  /'
            return 0
        fi
    fi
    echo "[watchdog] NOT RUNNING"
    return 1
}

case "${1:-start}" in
    start)   start_watchdog ;;
    stop)    stop_watchdog ;;
    status)  status_watchdog ;;
    *)       echo "Usage: $0 {start|stop|status}" ;;
esac
