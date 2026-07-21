#!/usr/bin/env bash
# ══════════════════════════════════════════════════════════════════════════════
# 14-uptime/install.sh  ·  Uptime Kuma — self-hosted uptime monitoring
# ══════════════════════════════════════════════════════════════════════════════
#
#  Deploys Uptime Kuma into the kubeai-uptime namespace.
#  Safe to re-run — all kubectl apply calls are idempotent.
#
#  Usage:
#    chmod +x install.sh && ./install.sh
#
# ══════════════════════════════════════════════════════════════════════════════
set -euo pipefail

NS="kubeai-uptime"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
START_TIME=$(date +%s)

# ── Colours (matches lab-wide style) ─────────────────────────────────────────
RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'
CYAN='\033[0;36m'; BOLD='\033[1m'; DIM='\033[2m'; RESET='\033[0m'

ok()   { echo -e "${GREEN}  ✓  ${RESET}$*"; }
info() { echo -e "${CYAN}  ►  ${RESET}$*"; }
warn() { echo -e "${YELLOW}  ⚠  ${RESET}$*"; }
fail() { echo -e "${RED}  ✗  ${RESET}$*" >&2; }
step() { echo -e "\n${BOLD}${CYAN}══ $* ══${RESET}"; }
dim()  { echo -e "${DIM}     $*${RESET}"; }

elapsed() { echo $(( $(date +%s) - START_TIME )); }

# ── Banner ────────────────────────────────────────────────────────────────────
echo -e "${CYAN}"
cat <<'EOF'
  ██╗   ██╗██████╗ ████████╗██╗███╗   ███╗███████╗
  ██║   ██║██╔══██╗╚══██╔══╝██║████╗ ████║██╔════╝
  ██║   ██║██████╔╝   ██║   ██║██╔████╔██║█████╗
  ██║   ██║██╔═══╝    ██║   ██║██║╚██╔╝██║██╔══╝
  ╚██████╔╝██║        ██║   ██║██║ ╚═╝ ██║███████╗
   ╚═════╝ ╚═╝        ╚═╝   ╚═╝╚═╝     ╚═╝╚══════╝
  ██╗  ██╗██╗   ██╗███╗   ███╗ █████╗
  ██║ ██╔╝██║   ██║████╗ ████║██╔══██╗
  █████╔╝ ██║   ██║██╔████╔██║███████║
  ██╔═██╗ ██║   ██║██║╚██╔╝██║██╔══██║
  ██║  ██╗╚██████╔╝██║ ╚═╝ ██║██║  ██║
  ╚═╝  ╚═╝ ╚═════╝ ╚═╝     ╚═╝╚═╝  ╚═╝
EOF
echo -e "${RESET}${DIM}  Self-hosted Uptime Monitoring · KubeAI Operator Lab${RESET}\n"

# ── Step 1: Namespace ─────────────────────────────────────────────────────────
step "Namespace"
info "Applying namespace: ${NS}"
kubectl apply -f "${HERE}/namespace.yaml"
ok "Namespace ready."

# ── Step 2: PVC check ─────────────────────────────────────────────────────────
step "Storage Check"
info "Checking for 'standard' StorageClass (Minikube default)…"
if kubectl get storageclass standard >/dev/null 2>&1; then
  ok "StorageClass 'standard' found — PVC will be provisioned."
  USE_PVC=true
else
  warn "StorageClass 'standard' not found."
  warn "Uptime Kuma will use an emptyDir volume — monitors will not persist across pod restarts."
  warn "To use persistent storage, ensure a dynamic provisioner is installed."
  USE_PVC=false
fi

# ── Step 3: Deploy ────────────────────────────────────────────────────────────
step "Deploying Uptime Kuma"

if [ "$USE_PVC" = "true" ]; then
  info "Applying PVC + Deployment + Service…"
  kubectl apply -f "${HERE}/deployment.yaml"
else
  info "Applying Deployment (emptyDir fallback) + Service…"
  # Patch the deployment on the fly: replace PVC volume with emptyDir
  kubectl apply -f - <<EOF
$(kubectl kustomize "${HERE}" 2>/dev/null || \
  sed 's/persistentVolumeClaim:/emptyDir: {}\n          #persistentVolumeClaim:/' \
      "${HERE}/deployment.yaml" | \
  grep -v "claimName:")
EOF
  # Simpler, direct fallback: apply deployment.yaml but patch volume post-apply
  kubectl apply -f "${HERE}/deployment.yaml" || true
  info "Patching volume to emptyDir…"
  kubectl -n "${NS}" patch deployment uptime-kuma --type=json -p='[
    {"op":"replace","path":"/spec/template/spec/volumes/0","value":{"name":"data","emptyDir":{}}}
  ]' 2>/dev/null || warn "Could not patch to emptyDir automatically — PVC may be pending."
fi

# ── Step 4: Ingress ───────────────────────────────────────────────────────────
step "Ingress"
if kubectl get ingressclass nginx >/dev/null 2>&1; then
  info "Applying Ingress (uptime.kubeai.local)…"
  kubectl apply -f "${HERE}/ingress.yaml"
  ok "Ingress applied."
else
  warn "No 'nginx' IngressClass found — skipping ingress. Use port-forward instead."
  warn "Run: ./port-forward.sh start"
fi

# ── Step 5: Rollout ───────────────────────────────────────────────────────────
step "Rollout"
info "Waiting for Uptime Kuma to be ready (timeout: 120s)…"
if kubectl -n "${NS}" rollout status deployment/uptime-kuma --timeout=120s; then
  ok "Uptime Kuma is running."
else
  warn "Rollout timed out. Check pod status:"
  dim "kubectl -n ${NS} get pods"
  dim "kubectl -n ${NS} describe pod -l app=uptime-kuma"
  dim "kubectl -n ${NS} logs -l app=uptime-kuma"
fi

# ── Step 6: PVC status ────────────────────────────────────────────────────────
if [ "$USE_PVC" = "true" ]; then
  info "PVC status:"
  pvc_status=$(kubectl -n "${NS}" get pvc uptime-kuma-data \
    -o jsonpath='{.status.phase}' 2>/dev/null || echo "Unknown")
  if [ "$pvc_status" = "Bound" ]; then
    ok "PVC uptime-kuma-data is Bound."
  else
    warn "PVC is in phase '${pvc_status}'. Check: kubectl -n ${NS} describe pvc uptime-kuma-data"
  fi
fi

# ── Summary ───────────────────────────────────────────────────────────────────
secs=$(elapsed)
echo ""
echo -e "  ${BOLD}Uptime Kuma — Ready in ${secs}s${RESET}"
echo ""
printf "  %-26s %s\n" "Namespace:"       "${NS}"
printf "  %-26s %s\n" "Image:"           "louislam/uptime-kuma:1.23.16"
printf "  %-26s %s\n" "Persistence:"     "$([ "$USE_PVC" = "true" ] && echo "PVC (1Gi)" || echo "emptyDir (ephemeral)")"
echo ""
echo -e "  ${BOLD}Access (port-forward):${RESET}"
echo "    kubectl -n ${NS} port-forward svc/uptime-kuma 3001:3001"
echo "    Open http://localhost:3001"
echo ""
echo -e "  ${BOLD}Or start all port-forwards at once:${RESET}"
echo "    cd $(dirname "${HERE}") && ./port-forward.sh start"
echo ""
echo -e "  ${BOLD}Ingress (requires port-forward.sh active + /etc/hosts):${RESET}"
echo "    http://uptime.kubeai.local"
echo ""
echo -e "  ${DIM}First launch: create an admin account at http://localhost:3001${RESET}"
echo -e "  ${DIM}Add monitors for: real-app · n8n · Grafana · AI Bridge · Prometheus${RESET}"
echo ""
ok "${BOLD}Done.${RESET}"
