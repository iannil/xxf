#!/bin/sh
# Zero-subshell FIFO daemon trigger (~10ms clean / ~5ms cached); falls back to node scripts/build.mjs
DIR="${0%/*}/.."
REQ="$DIR/.xxf-cache/req.fifo"
RES="$DIR/.xxf-cache/res.fifo"
PID_FILE="$DIR/.xxf-cache/daemon.pid"

if [ -p "$REQ" ] && [ -p "$RES" ] && [ -f "$PID_FILE" ]; then
  read -r DPID < "$PID_FILE"
  if kill -0 "$DPID" 2>/dev/null; then
    printf '%s\n' "${*:-sdk demo}" > "$REQ"
    read -r LINE < "$RES"
    printf '%s\n' "$LINE"
    case "$LINE" in ERROR:*) exit 1 ;; esac
    exit 0
  fi
fi
exec node "$DIR/scripts/build.mjs" "$@"
