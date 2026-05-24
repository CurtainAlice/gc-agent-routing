#!/bin/bash
# gc_relay_watcher.sh - Auto-start and health-check for gc_relay.js
#
# Usage:
#   ./gc_relay_watcher.sh          # Check health, start if not running
#   ./gc_relay_watcher.sh start    # Start daemon
#   ./gc_relay_watcher.sh stop     # Stop daemon
#   ./gc_relay_watcher.sh restart  # Stop then start
#   ./gc_relay_watcher.sh status   # Check if running
#   ./gc_relay_watcher.sh watch    # Continuous health monitor
#   ./gc_relay_watcher.sh ensure   # Ensure running (start if not), quiet mode

set -euo pipefail

RELAY_DIR="/app/dist/server"
RELAY_JS="$RELAY_DIR/gc_relay.js"
PID_FILE="$RELAY_DIR/gc_relay.pid"
LOG_FILE="$RELAY_DIR/gc_relay.log"
TOKEN_FILE="/home/agent/.hermes-web-ui/.token"
WATCH_INTERVAL=30

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m'

QUIET=false
[[ "${1:-}" == "ensure" ]] && QUIET=true

log_info()  { $QUIET || echo -e "${GREEN}[relay-watcher]${NC} $*"; }
log_warn()  { $QUIET || echo -e "${YELLOW}[relay-watcher]${NC} $*"; }
log_error() { echo -e "${RED}[relay-watcher]${NC} $*" >&2; }

is_running() {
    [ -f "$PID_FILE" ] || return 1
    local pid
    pid=$(cat "$PID_FILE" 2>/dev/null | tr -d '[:space:]')
    [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null && return 0
    rm -f "$PID_FILE"
    return 1
}

get_pid() {
    [ -f "$PID_FILE" ] && cat "$PID_FILE" 2>/dev/null | tr -d '[:space:]'
}

check_auth_token() {
    [ -f "$TOKEN_FILE" ] && [ -s "$TOKEN_FILE" ] && return 0
    log_error "Auth token missing: $TOKEN_FILE (web server may be down)"
    return 1
}

start_relay() {
    if is_running; then
        log_info "GC Relay already running (PID: $(get_pid))"
        return 0
    fi
    check_auth_token || return 1
    [ -f "$RELAY_JS" ] || { log_error "Not found: $RELAY_JS"; return 1; }

    log_info "Starting GC Relay..."
    cd "$RELAY_DIR"
    node "$RELAY_JS" --daemon --verbose >> "$LOG_FILE" 2>&1

    # Wait for PID file (up to 5s)
    local i=0
    while [ ! -f "$PID_FILE" ] && [ $i -lt 10 ]; do sleep 0.5; i=$((i+1)); done

    if is_running; then
        log_info "GC Relay started (PID: $(get_pid))"
        return 0
    else
        log_error "Failed to start. Check: $LOG_FILE"
        return 1
    fi
}

stop_relay() {
    if ! is_running; then
        rm -f "$PID_FILE" 2>/dev/null
        log_info "GC Relay is not running"
        return 0
    fi
    local pid
    pid=$(get_pid)
    log_info "Stopping GC Relay (PID: $pid)..."
    kill -TERM "$pid" 2>/dev/null || true
    local i=0
    while kill -0 "$pid" 2>/dev/null && [ $i -lt 10 ]; do sleep 0.5; i=$((i+1)); done
    if kill -0 "$pid" 2>/dev/null; then
        log_warn "Force killing..."
        kill -9 "$pid" 2>/dev/null || true
        sleep 1
    fi
    rm -f "$PID_FILE"
    log_info "GC Relay stopped"
}

status_relay() {
    if is_running; then
        local pid
        pid=$(get_pid)
        echo "GC Relay: RUNNING (PID: $pid)"
        echo "Log: $LOG_FILE"
        echo "PID file: $PID_FILE"
        # Show last few log lines
        echo "Recent log:"
        tail -3 "$LOG_FILE" 2>/dev/null | sed 's/^/  /'
        return 0
    else
        echo "GC Relay: NOT RUNNING"
        return 1
    fi
}

watch_relay() {
    log_info "Starting health monitor (interval: ${WATCH_INTERVAL}s)"
    while true; do
        if ! is_running; then
            log_warn "Relay not running, attempting restart..."
            start_relay || log_error "Auto-restart failed"
        fi
        sleep "$WATCH_INTERVAL"
    done
}

# Main
case "${1:-start}" in
    start)   start_relay ;;
    stop)    stop_relay ;;
    restart) stop_relay; sleep 1; start_relay ;;
    status)  status_relay ;;
    watch)   watch_relay ;;
    ensure)  start_relay ;;
    *)       echo "Usage: $0 {start|stop|restart|status|watch|ensure}"; exit 1 ;;
esac
