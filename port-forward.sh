#!/usr/bin/env bash
# ══════════════════════════════════════════════════════════════════════════════
# port-forward.sh  ·  KubeAI Operator Lab  ·  Manage Port Forwards in Background
# ══════════════════════════════════════════════════════════════════════════════

set -euo pipefail

PID_FILE=".pf-pids"
LOG_FILE=".pf-logs"

# Service Config: "local_port:remote_port|namespace|service|label"
SERVICES=(
  "8080:80|ingress-nginx|ingress-nginx-controller|Ingress Router (hostname access)"
  "3000:80|kubeai-monitoring|kps-grafana|Grafana Dashboard"
  "8088:8088|kubeai-ai|ai-bridge|AI Bridge API"
  "3001:3001|kubeai-uptime|uptime-kuma|Uptime Kuma Dashboard"
)

info() { echo -e "\033[0;36m  ►  \033[0m$*"; }
ok()   { echo -e "\033[0;32m  ✓  \033[0m$*"; }
warn() { echo -e "\033[1;33m  ⚠  \033[0m$*"; }
fail() { echo -e "\033[0;31m  ✗  \033[0m$*" >&2; }

is_running() {
  local pid=$1
  ps -p "$pid" >/dev/null 2>&1
}

# ── macOS port 80→8080 redirect via pfctl ─────────────────────────────────────
# Port 80 is privileged on macOS; kubectl port-forward cannot bind to it without root.
# We forward ingress-nginx to localhost:8080 and use pfctl to transparently
# redirect :80 → :8080 so http://n8n.kubeai.local (no port) still works.
setup_port_redirect() {
  # Enable pf if not already running (required on macOS before adding rules)
  sudo pfctl -e 2>/dev/null || true

  if sudo pfctl -s nat 2>/dev/null | grep -q '8080'; then
    info "Port redirect 80→8080 already active"
    return
  fi
  info "Setting up port redirect localhost:80 → localhost:8080 (requires sudo)"
  # -e enables pf; -f - loads rules from stdin; existing rules are replaced
  {
    echo 'rdr pass on lo0 inet proto tcp from any to any port 80 -> 127.0.0.1 port 8080'
  } | sudo pfctl -ef - 2>/dev/null \
    && ok "Port redirect localhost:80 → localhost:8080 active" \
    || warn "pfctl redirect failed — use http://n8n.kubeai.local:8080 directly"
}

teardown_port_redirect() {
  sudo pfctl -F nat 2>/dev/null && ok "Port redirect removed" || true
}

start_forwards() {
  if [ -f "$PID_FILE" ]; then
    warn "Port-forwards might already be running (found $PID_FILE). Run stop first."
    return
  fi

  setup_port_redirect

  echo "==> Starting port forwards in the background..."
  touch "$LOG_FILE"

  # Clean old logs
  echo "--- Start $(date) ---" > "$LOG_FILE"

  declare -a pids=()

  for entry in "${SERVICES[@]}"; do
    IFS='|' read -r ports ns svc label <<< "$entry"
    local local_port="${ports%%:*}"

    # Check if local port is already in use
    if lsof -Pi :"$local_port" -sTCP:LISTEN -t >/dev/null ; then
      warn "Local port $local_port is already in use. Skipping port forward for $label."
      continue
    fi

    # Run in background
    kubectl -n "$ns" port-forward "svc/$svc" "$ports" >> "$LOG_FILE" 2>&1 &
    local pid=$!
    pids+=("$pid:$label:$local_port")
    ok "Started $label: http://localhost:$local_port -> svc/$svc ($ports) [PID $pid]"
  done

  # Save PIDs to file
  for p in "${pids[@]}"; do
    echo "$p" >> "$PID_FILE"
  done
}

stop_forwards() {
  if [ ! -f "$PID_FILE" ]; then
    info "No running port forwards found."
    return
  fi

  teardown_port_redirect

  echo "==> Stopping port forwards..."
  while read -r line; do
    # Skip empty lines
    [ -z "$line" ] && continue
    IFS=':' read -r pid label port <<< "$line"
    if is_running "$pid"; then
      kill "$pid" 2>/dev/null || true
      ok "Stopped $label (PID $pid on port $port)"
    else
      warn "$label (PID $pid) was already stopped."
    fi
  done < "$PID_FILE"

  rm -f "$PID_FILE"
}

status_forwards() {
  if [ ! -f "$PID_FILE" ]; then
    echo "No active background port forwards."
    return
  fi

  printf "  %-25s %-8s %-12s %s\n" "Service" "PID" "Local Port" "Status"
  echo "  ------------------------------------------------------------"
  while read -r line; do
    # Skip empty lines
    [ -z "$line" ] && continue
    IFS=':' read -r pid label port <<< "$line"
    if is_running "$pid"; then
      printf "  %-25s %-8s %-12s \033[0;32mRUNNING\033[0m\n" "$label" "$pid" "$port"
    else
      printf "  %-25s %-8s %-12s \033[0;31mSTOPPED\033[0m\n" "$label" "$pid" "$port"
    fi
  done < "$PID_FILE"
}

case "${1:-start}" in
  start) start_forwards ;;
  stop) stop_forwards ;;
  status) status_forwards ;;
  *) echo "Usage: $0 {start|stop|status}" ;;
esac
