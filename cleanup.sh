#!/usr/bin/env bash
# cleanup.sh. One-click teardown for the KubeAI Operator Lab.
#
# Default:   soft cleanup. Keeps the Minikube cluster, removes every
#            resource this lab installed, in reverse bring-up order.
# --nuke:    hard cleanup. Deletes the Minikube profile and stops Colima.
#            Fastest path back to zero.
# --yes:     skip the confirmation prompt.
#
# Usage:
#   ./cleanup.sh              # soft, interactive
#   ./cleanup.sh --yes        # soft, no prompt
#   ./cleanup.sh --nuke       # hard, interactive
#   ./cleanup.sh --nuke --yes # hard, no prompt (CI, scripts)
#
# Env overrides:
#   MINIKUBE_PROFILE   default: kubeai
#   KEEP_COLIMA=1      with --nuke, keep Colima running after minikube delete

set -uo pipefail

PROFILE="${MINIKUBE_PROFILE:-kubeai}"
NUKE=0
ASSUME_YES=0

for arg in "$@"; do
  case "$arg" in
    --nuke)   NUKE=1 ;;
    --yes|-y) ASSUME_YES=1 ;;
    -h|--help)
      sed -n '2,20p' "$0"; exit 0 ;;
    *)
      echo "Unknown flag: $arg" >&2; exit 2 ;;
  esac
done

c_red()   { printf '\033[1;31m%s\033[0m\n' "$*"; }
c_grn()   { printf '\033[1;32m%s\033[0m\n' "$*"; }
c_ylw()   { printf '\033[1;33m%s\033[0m\n' "$*"; }
c_hdr()   { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }

confirm() {
  [[ "$ASSUME_YES" -eq 1 ]] && return 0
  local prompt="$1"
  read -r -p "$prompt [y/N] " reply
  [[ "$reply" =~ ^[Yy]$ ]]
}

# Best-effort helper. Runs the command, doesn't abort on failure.
try() { "$@" >/dev/null 2>&1 || true; }

# --- Hard cleanup -----------------------------------------------------------
if [[ "$NUKE" -eq 1 ]]; then
  c_red "Hard cleanup. This will DELETE the '${PROFILE}' Minikube profile and all its data."
  if ! confirm "Proceed?"; then
    echo "Aborted."; exit 0
  fi

  c_hdr "Deleting Minikube profile '${PROFILE}'"
  if command -v minikube >/dev/null; then
    minikube delete --profile "${PROFILE}" || true
  else
    c_ylw "minikube not on PATH, skipping"
  fi

  if [[ "${KEEP_COLIMA:-0}" -ne 1 ]] && command -v colima >/dev/null; then
    c_hdr "Stopping Colima"
    colima stop || true
  fi

  c_grn "Nuke complete. Bring it back up with 01-cluster/start.sh."
  exit 0
fi

# --- Soft cleanup -----------------------------------------------------------
c_ylw "Soft cleanup. Cluster '${PROFILE}' stays. Resources go."
if ! confirm "Proceed?"; then
  echo "Aborted."; exit 0
fi

# Make sure we're pointed at the lab cluster before nuking anything.
if ! kubectl config use-context "${PROFILE}" >/dev/null 2>&1; then
  c_red "Context '${PROFILE}' not found. Is the cluster up?"
  exit 1
fi

CURRENT_CTX="$(kubectl config current-context 2>/dev/null || echo '')"
if [[ "$CURRENT_CTX" != "$PROFILE" ]]; then
  c_red "Refusing to run: current context is '$CURRENT_CTX', expected '$PROFILE'."
  exit 1
fi

# 1. CI/CD (ArgoCD)
c_hdr "13-ci-cd: remove ArgoCD namespace if present"
try kubectl delete ns argocd --wait=false

# 2. Scaling (HPAs, PDBs)
c_hdr "12-scaling: HPAs and PDBs"
try kubectl -n kubeai-app        delete hpa real-app
try kubectl -n kubeai-ai         delete hpa ai-bridge
try kubectl -n kubeai-app        delete pdb real-app
try kubectl -n kubeai-ai         delete pdb ai-bridge
try kubectl -n kubeai-automation delete pdb n8n

# 3. Automation (workflow lives in n8n UI, nothing cluster-side)

# 4. AI bridge
c_hdr "05-ai: bridge Deployment, Service, RBAC, Secrets"
try kubectl -n kubeai-ai delete deploy ai-bridge
try kubectl -n kubeai-ai delete svc    ai-bridge
try kubectl -n kubeai-ai delete secret ai-bridge-secrets
try kubectl -n kubeai-ai delete cm     ai-bridge-rules
try kubectl -n kubeai-ai delete sa     ai-bridge
try kubectl               delete clusterrolebinding ai-bridge-read
try kubectl               delete clusterrole        kubeai-bridge-read
try kubectl -n kubeai-app delete rolebinding        ai-bridge-scoped-mutator
try kubectl -n kubeai-app delete role               kubeai-bridge-scoped-mutator

# 5. n8n
c_hdr "04-n8n: Deployment, Service, Ingress, Secret, PVC"
try kubectl -n kubeai-automation delete ingress  n8n
try kubectl -n kubeai-automation delete svc      n8n
try kubectl -n kubeai-automation delete deploy   n8n
try kubectl -n kubeai-automation delete secret   n8n-auth db-n8n
try kubectl -n kubeai-automation delete pvc      --all

# 6. App
c_hdr "02-app: real-app + ingress"
try kubectl -n kubeai-app delete ingress  real-app
try kubectl -n kubeai-app delete svc      real-app
try kubectl -n kubeai-app delete deploy   real-app
try kubectl -n kubeai-app delete cm       real-app-config
try kubectl -n kubeai-app delete secret   db-realapp

# 7. Security (NetworkPolicies, Quotas, LimitRanges)
c_hdr "11-security: NetworkPolicies, quotas, limits"
for ns in kubeai-app kubeai-ai kubeai-automation kubeai-monitoring kubeai-data; do
  try kubectl -n "$ns" delete networkpolicy --all
  try kubectl -n "$ns" delete resourcequota --all
  try kubectl -n "$ns" delete limitrange   --all
done

# 8. Monitoring (Helm release)
c_hdr "03-monitoring: kube-prometheus-stack"
try helm -n kubeai-monitoring uninstall kps
try kubectl -n kubeai-monitoring delete pvc --all

# 9. LoadBalancer (MetalLB)
c_hdr "10-loadbalancer: MetalLB + pools + ingress-nginx LB"
try helm -n ingress-nginx uninstall ingress-nginx
try kubectl -n metallb-system delete l2advertisement --all
try kubectl -n metallb-system delete ipaddresspool   --all
try kubectl delete ns ingress-nginx --wait=false
try kubectl delete ns metallb-system --wait=false

# 10. Database (Postgres Helm release + PVCs)
c_hdr "09-database: Postgres release and PVCs"
try helm -n kubeai-data uninstall postgres
try kubectl -n kubeai-data delete pvc --all
try kubectl -n kubeai-data delete secret pg-auth

# 11. Namespaces last (resources inside are already gone; this finishes the job)
c_hdr "01-cluster: namespaces"
for ns in kubeai-app kubeai-ai kubeai-automation kubeai-monitoring kubeai-data; do
  try kubectl delete ns "$ns" --wait=false
done

# 12. Local scratch (venv, pycache). Safe to skip with KEEP_LOCAL=1.
if [[ "${KEEP_LOCAL:-0}" -ne 1 ]]; then
  c_hdr "Local: guardrail .venv and __pycache__"
  HERE="$(cd "$(dirname "$0")" && pwd)"
  try rm -rf "${HERE}/07-guardrails/.venv"
  find "${HERE}" -type d -name '__pycache__' -prune -exec rm -rf {} + 2>/dev/null || true
fi

c_grn "Soft cleanup complete."
echo
echo "Cluster '${PROFILE}' is still running. Namespaces are marked for deletion"
echo "and finalize in the background. Verify with:"
echo "  kubectl get ns | grep kubeai"
echo
echo "For a full reset, re-run with --nuke."
