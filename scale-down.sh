#!/usr/bin/env bash
# ══════════════════════════════════════════════════════════════════════════════
# scale-down.sh  ·  KubeAI Operator Lab  ·  Scale workloads DOWN (save RAM)
# ══════════════════════════════════════════════════════════════════════════════
#
#  Scales application replicas back to minimum to reclaim Minikube resources.
#  Useful after a load-test or when switching focus to a different lab section.
#
#  What it does:
#    • Scales real-app  → 1 replica
#    • Scales ai-bridge → 1 replica
#    • Leaves n8n at 1 (unchanged)
#    • Prints freed resource estimate
#
# ══════════════════════════════════════════════════════════════════════════════
set -euo pipefail

START_TIME=$(date +%s)

# ── Colours ───────────────────────────────────────────────────────────────────
RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'
CYAN='\033[0;36m'; BOLD='\033[1m'; DIM='\033[2m'; RESET='\033[0m'

ok()   { echo -e "${GREEN}  ✓  ${RESET}$*"; }
info() { echo -e "${CYAN}  ►  ${RESET}$*"; }
warn() { echo -e "${YELLOW}  ⚠  ${RESET}$*"; }
step() { echo -e "\n${BOLD}${CYAN}══ $* ══${RESET}"; }
dim()  { echo -e "${DIM}     $*${RESET}"; }
elapsed() { echo $(( $(date +%s) - START_TIME )); }

echo -e "${CYAN}${BOLD}"
echo "  ▼  Scale-DOWN · KubeAI Operator Lab"
echo -e "${RESET}${DIM}  Returning deployments to minimum replicas to reclaim resources${RESET}"
echo ""

# ── Scale down ────────────────────────────────────────────────────────────────
step "Scale deployments DOWN"

scale_if_exists() {
  local ns="$1" deploy="$2" replicas="$3"
  if kubectl -n "$ns" get deployment "$deploy" >/dev/null 2>&1; then
    local current
    current=$(kubectl -n "$ns" get deployment "$deploy" \
      -o jsonpath='{.spec.replicas}' 2>/dev/null || echo "?")
    info "Scaling ${ns}/${deploy}: ${current} → ${replicas} replicas…"
    kubectl -n "$ns" scale deployment "$deploy" --replicas="$replicas"
    ok "${deploy}: scaled to ${replicas}."
  else
    warn "Deployment ${ns}/${deploy} not found — skipping."
  fi
}

scale_if_exists "kubeai-app"  "real-app"  1
scale_if_exists "kubeai-ai"   "ai-bridge" 1
info "n8n: already at 1 replica — no change."

# ── Wait ──────────────────────────────────────────────────────────────────────
step "Rollout status"
wait_rollout() {
  local ns="$1" deploy="$2"
  if kubectl -n "$ns" get deployment "$deploy" >/dev/null 2>&1; then
    info "Waiting for ${ns}/${deploy} to stabilize…"
    kubectl -n "$ns" rollout status deployment/"$deploy" --timeout=60s && \
      ok "${deploy} stable." || \
      warn "${deploy} not yet stable — check: kubectl -n ${ns} get pods"
  fi
}

wait_rollout "kubeai-app"  "real-app"
wait_rollout "kubeai-ai"   "ai-bridge"

# ── Status ────────────────────────────────────────────────────────────────────
step "Cluster status after scale-down"
echo ""
info "Deployments:"
for ns in kubeai-app kubeai-ai kubeai-automation; do
  kubectl -n "$ns" get deployments --no-headers 2>/dev/null | \
    while IFS= read -r line; do dim "  [$ns]  $line"; done || true
done

echo ""
info "Node resource pressure:"
kubectl top nodes 2>/dev/null | while IFS= read -r line; do dim "  $line"; done || \
  warn "kubectl top not available — metrics-server may be starting."

echo ""
echo -e "  ${BOLD}Elapsed: $(elapsed)s${RESET}"
echo ""
echo -e "  ${DIM}HPAs are still active — pods will scale back up under load.${RESET}"
echo -e "  ${DIM}To remove HPAs entirely: kubectl delete hpa -A${RESET}"
echo ""
ok "${BOLD}Scale-down complete.${RESET}"
