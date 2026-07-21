#!/usr/bin/env bash
# ══════════════════════════════════════════════════════════════════════════════
# scale-up.sh  ·  KubeAI Operator Lab  ·  Scale workloads UP (lab stress-test)
# ══════════════════════════════════════════════════════════════════════════════
#
#  Scales application replicas upward to simulate a loaded cluster.
#  Also applies HPAs and PDBs from 12-scaling/ if not already present.
#
#  What it does:
#    • Applies HPA + PDB manifests from 12-scaling/
#    • Scales real-app  → 3 replicas (floor for HPA min=2, bumped for headroom)
#    • Scales ai-bridge → 2 replicas
#    • Scales n8n       → 1 replica  (SQLite-backed, single writer)
#    • Prints replica status + HPA targets
#
#  Note: Minikube with the Docker driver runs a single node; there is no
#  multi-node cluster autoscaler in this lab. "Scale-up" here means scaling
#  application pods, not adding nodes.
#
# ══════════════════════════════════════════════════════════════════════════════
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCALING_DIR="${REPO_ROOT}/12-scaling"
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
echo "  ▲  Scale-UP · KubeAI Operator Lab"
echo -e "${RESET}${DIM}  Applying HPAs, PDBs, and bumping replicas${RESET}"
echo ""

# ── Step 1: Apply scaling manifests ──────────────────────────────────────────
step "Apply 12-scaling manifests"
if [ -d "$SCALING_DIR" ]; then
  for f in "${SCALING_DIR}"/*.yaml; do
    info "Applying $(basename "$f")…"
    kubectl apply -f "$f"
  done
  ok "HPA + PDB manifests applied."
else
  warn "12-scaling/ directory not found — skipping manifest apply."
fi

# ── Step 2: Scale deployments up ─────────────────────────────────────────────
step "Scale deployments UP"

scale_if_exists() {
  local ns="$1" deploy="$2" replicas="$3"
  if kubectl -n "$ns" get deployment "$deploy" >/dev/null 2>&1; then
    info "Scaling ${ns}/${deploy} → ${replicas} replicas…"
    kubectl -n "$ns" scale deployment "$deploy" --replicas="$replicas"
    ok "${deploy}: ${replicas} replicas requested."
  else
    warn "Deployment ${ns}/${deploy} not found — skipping."
  fi
}

scale_if_exists "kubeai-app"        "real-app"  3
scale_if_exists "kubeai-ai"         "ai-bridge" 2
# n8n is SQLite-backed; keep at 1 to avoid write conflicts
info "n8n: keeping at 1 replica (SQLite single-writer constraint)."

# ── Step 3: Wait for rollouts ─────────────────────────────────────────────────
step "Rollout status"
wait_rollout() {
  local ns="$1" deploy="$2"
  if kubectl -n "$ns" get deployment "$deploy" >/dev/null 2>&1; then
    info "Waiting for ${ns}/${deploy}…"
    kubectl -n "$ns" rollout status deployment/"$deploy" --timeout=90s && \
      ok "${deploy} ready." || \
      warn "${deploy} rollout not complete yet — check with: kubectl -n ${ns} get pods"
  fi
}

wait_rollout "kubeai-app"  "real-app"
wait_rollout "kubeai-ai"   "ai-bridge"

# ── Step 4: Status summary ────────────────────────────────────────────────────
step "Cluster status after scale-up"
echo ""
info "Deployments:"
for ns in kubeai-app kubeai-ai kubeai-automation; do
  kubectl -n "$ns" get deployments --no-headers 2>/dev/null | \
    while IFS= read -r line; do dim "  [$ns]  $line"; done || true
done

echo ""
info "HPAs:"
kubectl get hpa -A --no-headers 2>/dev/null | \
  while IFS= read -r line; do dim "  $line"; done || \
  warn "No HPAs found yet — metrics-server may need a moment."

echo ""
echo -e "  ${BOLD}Elapsed: $(elapsed)s${RESET}"
echo ""
echo -e "  ${DIM}Generate load to trigger HPA:${RESET}"
dim "  hey -z 60s -c 20 http://real-app.kubeai.local/work"
dim "  watch 'kubectl -n kubeai-app get hpa real-app'"
echo ""
ok "${BOLD}Scale-up complete.${RESET}"
