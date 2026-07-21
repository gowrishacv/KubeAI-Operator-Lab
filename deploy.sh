#!/usr/bin/env bash
# ══════════════════════════════════════════════════════════════════════════════
# deploy.sh  ·  KubeAI Operator Lab  ·  One-shot full-stack deploy
# ══════════════════════════════════════════════════════════════════════════════
#
#  Orchestrates every component script in the correct dependency order:
#
#    1. 01-cluster      → Minikube + Colima, namespaces
#    2. 10-loadbalancer → MetalLB L2
#    3. 03-monitoring   → kube-prometheus-stack (Helm)
#    4. 09-database     → Bitnami PostgreSQL (Helm)
#    5. 11-security     → PSS labels + NetworkPolicies
#    6. 02-app          → Flask real-app (docker build + apply)
#    7. 04-n8n          → n8n automation platform
#    8. 05-ai           → AI Bridge FastAPI (docker build + apply)
#    9. 07-guardrails   → run pytest suite (validation only)
#   10. scale-up        → scale the cluster to 3 nodes
#   11. scale-down      → scale the cluster to 1 node
#   12. 14-uptime       → Uptime Kuma (uptime monitoring)
#
#  Usage:
#    ./deploy.sh              # full deploy from scratch
#    ./deploy.sh --skip-to 4  # resume from step 4 (cluster already up)
#    ./deploy.sh --only 9     # run just step 9 (guardrail tests)
#    ./deploy.sh --dry-run    # print plan, run nothing
#
#  Options:
#    --skip-to N   Skip steps 1..N-1 (resume after partial deploy)
#    --only N      Run only step N
#    --no-wait     Don't wait for rollouts (faster, less safe)
#    --dry-run     Print the plan without executing
#    --help        This message
#
# ══════════════════════════════════════════════════════════════════════════════
set -euo pipefail

# ── Config ────────────────────────────────────────────────────────────────────
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROFILE="${MINIKUBE_PROFILE:-kubeai}"
DEPLOY_LOG="${REPO_ROOT}/.deploy-log.txt"
GLOBAL_START=$(date +%s)

# ── Colours ───────────────────────────────────────────────────────────────────
RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'
CYAN='\033[0;36m'; BOLD='\033[1m'; DIM='\033[2m'; RESET='\033[0m'

ok()   { echo -e "${GREEN}  ✓  ${RESET}$*"; }
info() { echo -e "${CYAN}  ►  ${RESET}$*"; }
warn() { echo -e "${YELLOW}  ⚠  ${RESET}$*"; }
fail() { echo -e "${RED}  ✗  ${RESET}$*" >&2; }
step() { echo -e "\n${BOLD}${CYAN}══════════════════════════════════════════${RESET}"; \
         echo -e "${BOLD}${CYAN}  $*${RESET}"; \
         echo -e "${BOLD}${CYAN}══════════════════════════════════════════${RESET}"; }
dim()  { echo -e "${DIM}     $*${RESET}"; }

elapsed_since() { echo $(( $(date +%s) - $1 )); }

# ── CLI args ──────────────────────────────────────────────────────────────────
SKIP_TO=1
ONLY=""
DRY_RUN=false
NO_WAIT=false

while [[ $# -gt 0 ]]; do
  case "$1" in
    --skip-to) SKIP_TO="$2"; shift 2 ;;
    --only)    ONLY="$2";    shift 2 ;;
    --dry-run) DRY_RUN=true; shift ;;
    --no-wait) NO_WAIT=true; shift ;;
    --help|-h)
      sed -n '2,30p' "$0" | sed 's/^# \?//'
      exit 0 ;;
    *) fail "Unknown option: $1"; exit 1 ;;
  esac
done

# ── Step registry ─────────────────────────────────────────────────────────────
# Format: "N|label|command"
declare -a STEPS=(
  "1|Cluster (Minikube + namespaces)|${REPO_ROOT}/01-cluster/start.sh"
  "2|Load Balancer (MetalLB L2)|${REPO_ROOT}/10-loadbalancer/install.sh"
  "3|Monitoring (kube-prometheus-stack)|${REPO_ROOT}/03-monitoring/install.sh"
  "4|Database (Bitnami PostgreSQL)|${REPO_ROOT}/09-database/install.sh"
  "5|Security (PSS + NetworkPolicies)|${REPO_ROOT}/11-security/apply.sh"
  "6|App (Flask real-app)|${REPO_ROOT}/02-app/deploy.sh"
  "7|Automation (n8n)|${REPO_ROOT}/04-n8n/deploy.sh"
  "8|AI Bridge (FastAPI)|${REPO_ROOT}/05-ai/deploy.sh"
  "9|Guardrail Tests (pytest)|guardrail_tests"
  "10|Scale-up (3 nodes)|${REPO_ROOT}/scale-up.sh"
  "11|Scale-down (1 node)|${REPO_ROOT}/scale-down.sh"
  "12|Uptime Monitor (Uptime Kuma)|${REPO_ROOT}/14-uptime/install.sh"
)

# ── Guardrail test function (no separate script needed) ───────────────────────
guardrail_tests() {
  local venv="${REPO_ROOT}/07-guardrails/.venv"

  # Detect stale venv (e.g. created under a different directory name/path)
  if [ -d "$venv" ] && ! "${venv}/bin/python3" -c "" &>/dev/null; then
    info "Stale venv detected (python path mismatch) — recreating…"
    rm -rf "$venv"
  fi

  if [ ! -d "$venv" ]; then
    info "Setting up guardrail venv…"
    python3 -m venv "$venv"
  fi

  # Always use explicit venv binaries — do not rely on PATH after activate
  if ! "${venv}/bin/pytest" --version &>/dev/null; then
    info "pytest not found in venv — installing dependencies…"
    "${venv}/bin/pip" install --prefer-binary -r "${REPO_ROOT}/07-guardrails/requirements.txt"
  fi

  cd "${REPO_ROOT}/07-guardrails"
  "${venv}/bin/pytest" -q --tb=short
  cd "${REPO_ROOT}"
}

# ── /etc/hosts auto-patch ─────────────────────────────────────────────────────
# Upserts *.kubeai.local → current Minikube IP so the lab works at any location
# (home, coffee shop, etc.) without manual /etc/hosts edits.
patch_hosts() {
  # On Mac with Minikube Docker driver, 192.168.49.x is NOT routable from the host.
  # We port-forward ingress-nginx → localhost:80 (via port-forward.sh), so /etc/hosts
  # must point *.kubeai.local at 127.0.0.1 — not the Minikube node IP.
  local target="127.0.0.1"
  local hosts="n8n.kubeai.local real-app.kubeai.local uptime.kubeai.local"
  local marker="# kubeai-lab-managed"

  # Check if entry is already correct
  local existing
  existing=$(grep "$marker" /etc/hosts 2>/dev/null || true)
  if echo "$existing" | grep -q "^${target}.*${marker}$"; then
    info "/etc/hosts already up-to-date (${target} → ${hosts})"
    return
  fi

  info "Patching /etc/hosts: ${target} → ${hosts}"
  sudo bash -c "
    grep -v '${marker}' /etc/hosts > /tmp/hosts.tmp
    echo '${target}  ${hosts}  ${marker}' >> /tmp/hosts.tmp
    cp /tmp/hosts.tmp /etc/hosts
  "
  info "/etc/hosts updated — run './port-forward.sh start' to activate ingress routing"
}

# ── Banner ────────────────────────────────────────────────────────────────────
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
  echo -e "${RESET}${DIM}  One-shot full-stack deploy · $(date '+%Y-%m-%d %H:%M:%S')${RESET}"
  echo ""
}

# ── Print plan ────────────────────────────────────────────────────────────────
print_plan() {
  echo -e "${BOLD}  Deploy plan:${RESET}"
  for entry in "${STEPS[@]}"; do
    IFS='|' read -r n label _cmd <<< "$entry"
    if [[ -n "$ONLY" && "$n" != "$ONLY" ]]; then
      echo -e "  ${DIM}  [$n] $label  ← skipped${RESET}"
    elif [[ -z "$ONLY" && "$n" -lt "$SKIP_TO" ]]; then
      echo -e "  ${DIM}  [$n] $label  ← skipped (--skip-to ${SKIP_TO})${RESET}"
    else
      echo -e "  ${GREEN}  [$n] $label${RESET}"
    fi
  done
  echo ""
}

# ── Check a step's script exists ──────────────────────────────────────────────
preflight_check() {
  local all_ok=true
  for entry in "${STEPS[@]}"; do
    IFS='|' read -r n label cmd <<< "$entry"

    # Skip validation for steps that won't run
    if [[ -n "$ONLY" && "$n" != "$ONLY" ]]; then continue; fi
    if [[ -z "$ONLY" && "$n" -lt "$SKIP_TO" ]]; then continue; fi

    [[ "$cmd" == "guardrail_tests" ]] && continue
    if [[ ! -f "$cmd" ]]; then
      # Step 5 (security) might not have apply.sh yet — soft-warn only
      if [[ "$n" == "5" ]]; then
        warn "Step $n: ${cmd} not found — step will be SKIPPED."
      else
        fail "Step $n: ${cmd} not found!"
        all_ok=false
      fi
    fi
  done
  $all_ok || { fail "Missing scripts detected. Aborting."; exit 1; }
}

# ── Result tracking ───────────────────────────────────────────────────────────
declare -A STEP_STATUS=()
declare -A STEP_ELAPSED=()

run_step() {
  local n="$1" label="$2" cmd="$3"
  local t0; t0=$(date +%s)

  step "Step ${n} · ${label}"

  if [[ "$DRY_RUN" == true ]]; then
    info "[DRY RUN] Would run: ${cmd}"
    STEP_STATUS[$n]="dry-run"
    STEP_ELAPSED[$n]=0
    return
  fi

  # Guard: skip missing optional steps
  if [[ "$cmd" != "guardrail_tests" && ! -f "$cmd" ]]; then
    warn "Script not found → skipping step $n"
    STEP_STATUS[$n]="skipped"
    STEP_ELAPSED[$n]=0
    return
  fi

  # Make executable
  [[ "$cmd" != "guardrail_tests" ]] && chmod +x "$cmd"

  # Run
  if [[ "$cmd" == "guardrail_tests" ]]; then
    guardrail_tests
  else
    bash "$cmd"
  fi

  local rc=$?
  local dt; dt=$(elapsed_since "$t0")

  if [[ "$rc" -eq 0 ]]; then
    ok "Step ${n} complete in ${dt}s"
    STEP_STATUS[$n]="✅  ok"
  else
    fail "Step ${n} FAILED (exit ${rc}) after ${dt}s"
    STEP_STATUS[$n]="❌  failed"
    STEP_ELAPSED[$n]=$dt
    # Ask to continue or abort
    echo ""
    read -r -p "  Step ${n} failed. Continue to next step? (y/N) " cont
    [[ "$cont" =~ ^[Yy]$ ]] || { fail "Aborting deploy."; print_summary; exit 1; }
  fi

  STEP_ELAPSED[$n]=$dt
}

# ── Final summary ─────────────────────────────────────────────────────────────
print_summary() {
  local total; total=$(elapsed_since "$GLOBAL_START")
  echo ""
  echo -e "${BOLD}${CYAN}══════════════════════════════════════════${RESET}"
  echo -e "${BOLD}${CYAN}  Deploy Summary${RESET}"
  echo -e "${BOLD}${CYAN}══════════════════════════════════════════${RESET}"
  printf "  %-4s %-38s %-10s %s\n" "Step" "Component" "Status" "Time"
  echo -e "  ${DIM}────────────────────────────────────────────────────────${RESET}"
  for entry in "${STEPS[@]}"; do
    IFS='|' read -r n label _cmd <<< "$entry"
    local st="${STEP_STATUS[$n]:-skipped}"
    local et="${STEP_ELAPSED[$n]:-—}"
    printf "  %-4s %-38s %-10s %ss\n" "[$n]" "$label" "$st" "$et"
  done
  echo -e "  ${DIM}────────────────────────────────────────────────────────${RESET}"
  echo -e "  ${BOLD}Total elapsed: ${total}s${RESET}"
  echo ""
  echo -e "  ${DIM}Access points:${RESET}"
  if command -v kubectl &>/dev/null; then
    local ip; ip=$(kubectl -n ingress-nginx get svc ingress-nginx-controller -o jsonpath='{.status.loadBalancer.ingress[0].ip}' 2>/dev/null || echo "")
    if [[ -z "$ip" ]]; then
      ip=$(minikube -p "${PROFILE}" ip 2>/dev/null || echo "<minikube-ip>")
    fi
    echo -e "  ${DIM}  real-app  → http://real-app.kubeai.local${RESET}"
    echo -e "  ${DIM}  n8n       → http://n8n.kubeai.local${RESET}"
    echo -e "  ${DIM}  Grafana   → http://localhost:3000   (run ./port-forward.sh start)${RESET}"
    echo -e "  ${DIM}  AI Bridge → http://localhost:8088${RESET}"
  fi
  echo ""
  echo -e "  ${DIM}Dashboard → open dashboard/index.html in browser${RESET}"
  echo ""
}

# ── Main ──────────────────────────────────────────────────────────────────────
banner
preflight_check
print_plan
patch_hosts   # always sync /etc/hosts → current Minikube IP

if [[ "$DRY_RUN" == true ]]; then
  warn "DRY RUN mode — no changes will be made."
fi

for entry in "${STEPS[@]}"; do
  IFS='|' read -r n label cmd <<< "$entry"

  # --only filter
  if [[ -n "$ONLY" ]]; then
    if [[ "$n" != "$ONLY" ]]; then
      STEP_STATUS[$n]="skipped"
      STEP_ELAPSED[$n]="—"
      continue
    fi
  # --skip-to filter
  elif [[ "$n" -lt "$SKIP_TO" ]]; then
    STEP_STATUS[$n]="skipped"
    STEP_ELAPSED[$n]="—"
    continue
  fi

  run_step "$n" "$label" "$cmd"
done

print_summary
