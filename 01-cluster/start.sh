#!/usr/bin/env bash
# 01-cluster/start.sh  ·  v2 (improved)
# Bring up Minikube on Colima with enough headroom for Prometheus + n8n + AI bridge.
# Improvements over v1:
#   • Coloured, structured output with ✓ / ✗ / ► symbols
#   • Pre-flight security scan (RBAC yaml lint, secret placeholder detection)
#   • Health verification after each step
#   • Summary table at the end
#   • Idempotent — safe to re-run on an already-running cluster
set -euo pipefail

# ── Config ──────────────────────────────────────────────────────────────────
PROFILE="${MINIKUBE_PROFILE:-kubeai}"
CPUS="${MINIKUBE_CPUS:-4}"
MEMORY="${MINIKUBE_MEMORY:-6144}"
DISK="${MINIKUBE_DISK:-40g}"
K8S_VERSION="${K8S_VERSION:-v1.29.4}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(dirname "${SCRIPT_DIR}")"
START_TIME=$(date +%s)

# ── Colours ──────────────────────────────────────────────────────────────────
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
BOLD='\033[1m'
DIM='\033[2m'
RESET='\033[0m'

# ── Helpers ──────────────────────────────────────────────────────────────────
ok()   { echo -e "${GREEN}  ✓  ${RESET}$*"; }
info() { echo -e "${CYAN}  ►  ${RESET}$*"; }
warn() { echo -e "${YELLOW}  ⚠  ${RESET}$*"; }
fail() { echo -e "${RED}  ✗  ${RESET}$*" >&2; }
step() { echo -e "\n${BOLD}${CYAN}══ $* ══${RESET}"; }
dim()  { echo -e "${DIM}     $*${RESET}"; }

banner() {
  echo -e "${CYAN}"
  cat <<'EOF'
  ██╗  ██╗██╗   ██╗██████╗ ███████╗ █████╗ ██╗
  ██║ ██╔╝██║   ██║██╔══██╗██╔════╝██╔══██╗██║
  █████╔╝ ██║   ██║██████╔╝█████╗  ███████║██║
  ██╔═██╗ ██║   ██║██╔══██╗██╔══╝  ██╔══██║██║
  ██║  ██╗╚██████╔╝██████╔╝███████╗██║  ██║██║
  ╚═╝  ╚═╝ ╚═════╝ ╚═════╝ ╚══════╝╚═╝  ╚═╝╚═╝
EOF
  echo -e "${RESET}${DIM}  KubeAI Operator Lab · Cluster Bootstrap v2${RESET}\n"
}

install_if_missing() {
  local tool="$1"
  local brew_pkg="${2:-$1}"
  if command -v "$tool" >/dev/null 2>&1; then
    local ver
    ver=$("$tool" version --client 2>/dev/null | head -1 || "$tool" --version 2>/dev/null | head -1 || echo "found")
    ok "$tool → ${DIM}${ver}${RESET}"
  else
    warn "$tool not found. Installing via Homebrew…"
    if ! command -v brew >/dev/null 2>&1; then
      fail "Homebrew not found. Install from https://brew.sh then re-run."
      exit 1
    fi
    brew install "$brew_pkg"
    ok "$tool installed."
  fi
}

elapsed() {
  local end_time
  end_time=$(date +%s)
  echo $(( end_time - START_TIME ))
}

# ── Pre-flight security scan ─────────────────────────────────────────────────
security_preflight() {
  step "Pre-flight Security Scan"
  local issues=0

  # 1. Detect placeholder secrets
  info "Checking for placeholder tokens in manifests…"
  if grep -r --include="*.yaml" "dev-token-swap-me\|changeme\|password123\|admin123" \
      "${REPO_ROOT}" 2>/dev/null | grep -v ".git" | grep -q .; then
    warn "Placeholder secrets detected — rotate before production use."
    grep -r --include="*.yaml" "dev-token-swap-me\|changeme\|password123\|admin123" \
        "${REPO_ROOT}" 2>/dev/null | grep -v ".git" | while read -r line; do
      dim "  → $line"
    done
    (( issues++ )) || true
  else
    ok "No placeholder secrets in YAML manifests."
  fi

  # 2. Check no wildcards in RBAC
  info "Checking for wildcard verbs in RBAC manifests…"
  if grep -r --include="*.yaml" 'verbs:.*"\*"' "${REPO_ROOT}" 2>/dev/null | grep -v ".git" | grep -q .; then
    fail "Wildcard verb (*) found in RBAC — this is insecure."
    (( issues++ )) || true
  else
    ok "No wildcard RBAC verbs found."
  fi

  # 3. Check for latest image tags
  info "Checking for :latest image tags in manifests…"
  local latest_count
  latest_count=$(grep -r --include="*.yaml" "image:.*:latest" "${REPO_ROOT}" 2>/dev/null | grep -v ".git" | grep -vc "^$" || true)
  if [ "$latest_count" -gt 0 ]; then
    warn "${latest_count} :latest image tag(s) found — pin to digest for reproducibility."
  else
    ok "No :latest image tags found."
  fi

  # 4. Check guardrail tests
  info "Checking guardrail test status…"
  if command -v python3 >/dev/null 2>&1; then
    local venv_dir="${REPO_ROOT}/07-guardrails/.venv"
    if [ -d "$venv_dir" ]; then
      if (cd "${REPO_ROOT}/07-guardrails" && source .venv/bin/activate && pytest -q --tb=no -q 2>&1 | tail -1 | grep -q "passed"); then
        ok "Guardrail tests: all passing."
      else
        fail "Guardrail tests failing — fix before deploying AI bridge."
        (( issues++ )) || true
      fi
    else
      warn "Guardrail venv not set up. Run: cd 07-guardrails && python3 -m venv .venv && source .venv/bin/activate && pip install -r requirements.txt && pytest -q"
    fi
  fi

  # 5. Check for hard-coded kubeconfig paths
  info "Checking for hard-coded kubeconfig paths in scripts…"
  if grep -r --include="*.sh" "KUBECONFIG=/\|kubeconfig=/" "${REPO_ROOT}" 2>/dev/null | grep -v ".git" | grep -q .; then
    warn "Hard-coded kubeconfig path detected — prefer KUBECONFIG env var."
  else
    ok "No hard-coded kubeconfig paths."
  fi

  echo ""
  if [ "$issues" -eq 0 ]; then
    ok "${BOLD}Pre-flight PASSED (0 issues).${RESET}"
  else
    warn "${BOLD}Pre-flight found ${issues} issue(s). Review above before proceeding.${RESET}"
    echo ""
    read -r -p "  Continue anyway? (y/N) " confirm
    [[ "$confirm" =~ ^[Yy]$ ]] || { fail "Aborting."; exit 1; }
  fi
}

# ── Dependency checks ────────────────────────────────────────────────────────
check_dependencies() {
  step "Dependency Check"
  install_if_missing colima colima
  install_if_missing docker docker
  install_if_missing minikube minikube
  install_if_missing kubectl kubernetes-cli
  install_if_missing helm helm
  install_if_missing k9s k9s
  install_if_missing kubectx kubectx
  install_if_missing kubens kubectx
  install_if_missing stern stern
  install_if_missing fzf fzf
  install_if_missing popeye derailed/popeye/popeye
  install_if_missing krew krew
  install_if_missing kubecolor kubecolor
  install_if_missing kubescape kubescape
  install_if_missing pluto FairwindsOps/tap/pluto

  # Check kubectl version compatibility
  local k8s_minor
  k8s_minor=$(echo "${K8S_VERSION}" | sed 's/v1\.//' | cut -d. -f1)
  ok "Target Kubernetes: ${K8S_VERSION} (1.${k8s_minor}.x)"
}

# ── Colima ───────────────────────────────────────────────────────────────────
start_colima() {
  step "Colima (Docker Runtime)"
  if colima status >/dev/null 2>&1; then
    ok "Colima already running."
    dim "$(colima status 2>&1 | head -3)"
  else
    info "Starting Colima with Docker runtime…"
    dim "  CPUs: 4  Memory: 8GB  Disk: 60GB"
    colima start --cpu 4 --memory 8 --disk 60 --runtime docker
    ok "Colima started."
  fi
}

# ── Minikube ─────────────────────────────────────────────────────────────────
start_minikube() {
  step "Minikube Cluster (profile: ${PROFILE})"

  local mk_status
  mk_status=$(minikube status --profile "${PROFILE}" 2>/dev/null | grep "host:" | awk '{print $2}' || echo "Stopped")

  if [ "$mk_status" = "Running" ]; then
    ok "Minikube profile '${PROFILE}' already running."
    dim "$(minikube status --profile "${PROFILE}" 2>/dev/null | head -5)"
  else
    info "Starting Minikube profile '${PROFILE}'…"
    dim "  Driver: docker | CPUs: ${CPUS} | Memory: ${MEMORY}MB | Disk: ${DISK} | K8s: ${K8S_VERSION}"
    minikube start \
      --profile "${PROFILE}" \
      --driver=docker \
      --cpus="${CPUS}" \
      --memory="${MEMORY}" \
      --disk-size="${DISK}" \
      --kubernetes-version="${K8S_VERSION}" \
      --addons=metrics-server,ingress \
      --wait=all

    ok "Minikube started."
  fi

  kubectl config use-context "${PROFILE}"
  ok "kubectl context set to '${PROFILE}'."
}

# ── Namespaces ───────────────────────────────────────────────────────────────
apply_namespaces() {
  step "Base Namespaces"
  info "Applying ${SCRIPT_DIR}/namespaces.yaml…"
  kubectl apply -f "${SCRIPT_DIR}/namespaces.yaml"

  echo ""
  info "Namespace status:"
  kubectl get ns | grep kubeai | while IFS= read -r line; do
    dim "  $line"
  done
  ok "Namespaces ready."
}

# ── Verification ─────────────────────────────────────────────────────────────
verify_cluster() {
  step "Cluster Verification"

  info "Nodes:"
  kubectl get nodes -o wide | while IFS= read -r line; do dim "  $line"; done

  echo ""
  info "kube-system pods (sampling first 6):"
  kubectl get pods -n kube-system --no-headers 2>/dev/null | head -6 | while IFS= read -r line; do
    dim "  $line"
  done

  echo ""
  info "Metrics server:"
  if kubectl top nodes >/dev/null 2>&1; then
    ok "metrics-server responding."
  else
    warn "metrics-server not ready yet — wait ~60s and try: kubectl top nodes"
  fi
}

# ── Summary ──────────────────────────────────────────────────────────────────
print_summary() {
  local secs
  secs=$(elapsed)
  step "Done ✓"
  echo ""
  echo -e "  ${BOLD}KubeAI Operator Lab — Cluster Up${RESET}"
  echo ""
  printf "  %-24s %s\n" "Profile:"       "${PROFILE}"
  printf "  %-24s %s\n" "K8s version:"   "${K8S_VERSION}"
  printf "  %-24s %s\n" "CPUs:"          "${CPUS}"
  printf "  %-24s %s\n" "Memory:"        "${MEMORY}MB"
  printf "  %-24s %s\n" "Disk:"          "${DISK}"
  printf "  %-24s %s\n" "Elapsed:"       "${secs}s"
  echo ""
  echo -e "  ${BOLD}Namespaces created:${RESET}"
  echo "    kubeai-app · kubeai-ai · kubeai-automation · kubeai-monitoring"
  echo ""
  echo -e "  ${BOLD}Next steps (in order):${RESET}"
  echo ""
  printf "  ${GREEN}%2d${RESET}. %s\n" 1 "cd ../09-database && ./install.sh       # Postgres"
  printf "  ${GREEN}%2d${RESET}. %s\n" 2 "cd ../10-loadbalancer && ./install.sh   # MetalLB"
  printf "  ${GREEN}%2d${RESET}. %s\n" 3 "cd ../03-monitoring && ./install.sh     # Prometheus + Grafana"
  printf "  ${GREEN}%2d${RESET}. %s\n" 4 "cd ../11-security && kubectl apply -f . # PSS + NetworkPolicies"
  printf "  ${GREEN}%2d${RESET}. %s\n" 5 "cd ../02-app && ./deploy.sh             # Flask real-app"
  printf "  ${GREEN}%2d${RESET}. %s\n" 6 "cd ../04-n8n && ./deploy.sh             # n8n"
  printf "  ${GREEN}%2d${RESET}. %s\n" 7 "cd ../07-guardrails && pytest -q        # Guardrail tests (must be green)"
  printf "  ${GREEN}%2d${RESET}. %s\n" 8 "cd ../05-ai && ./deploy.sh              # AI Bridge"
  printf "  ${GREEN}%2d${RESET}. %s\n" 9 "cd ../12-scaling && kubectl apply -f .  # HPAs + PDBs"
  printf "  ${GREEN}%2d${RESET}. %s\n" 10 "cd ../13-ci-cd                          # CI/CD wiring"
  printf "  ${GREEN}%2d${RESET}. %s\n" 11 "cd ../14-uptime && ./install.sh         # Uptime Kuma"
  echo ""
  echo -e "  ${DIM}Runbook: 08-docs/runbook.md${RESET}"
  echo -e "  ${DIM}Dashboard: open dashboard/index.html in a browser${RESET}"
  echo ""
  ok "${BOLD}Cluster is ready.${RESET}"
}

# ── Entry point ──────────────────────────────────────────────────────────────
main() {
  banner
  security_preflight
  check_dependencies
  start_colima
  start_minikube
  apply_namespaces
  verify_cluster
  print_summary
}

main "$@"
