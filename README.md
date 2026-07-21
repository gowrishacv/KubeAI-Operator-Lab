# KubeAI Operator Lab

AI-powered Kubernetes assistant. Converts natural language into safe `kubectl` execution, observes cluster state, and suggests fixes. Built as a realistic, interview-grade platform engineering lab.

## Flow

```
User → n8n → AI bridge → Guardrails → kubectl (in-cluster SA) → Kubernetes → Prometheus/Grafana
```

Three HTTP legs: `/suggest` (preview), `/confirm` (mint single-use token), `/execute` (run with token). Human approval is enforced by the token.

## Stack

- **Cluster**: Minikube on Colima (local), AKS path documented
- **Runtime**: Colima (Docker)
- **App**: Flask + Gunicorn (`real-app`) behind NGINX Ingress
- **LoadBalancer**: MetalLB (L2 mode) for real `LoadBalancer` services on bare metal
- **Database**: Bitnami PostgreSQL, shared instance, two logical DBs (`n8n`, `realapp`)
- **AI**: Ollama (primary, native API) + LM Studio (swappable, OpenAI-compatible). Both run on host.
- **Bridge**: FastAPI, in-cluster, owns prompt + guardrail + kubectl execution
- **Automation**: n8n (Postgres-backed), 3-step workflow
- **Observability**: kube-prometheus-stack (Prometheus + Grafana + Alertmanager + kube-state-metrics) + Uptime Kuma (black-box uptime monitoring & status page)
- **Security**: Pod Security Standards + NetworkPolicies + namespace-scoped RBAC
- **Scaling**: HPA v2 with asymmetric behavior, PDBs, ResourceQuotas + LimitRanges
- **CI/CD**: GitHub Actions (pytest, kubeconform, Trivy, buildx → GHCR), ArgoCD-ready
- **Productivity Tools**: k9s, kubectx & kubens, stern, fzf, popeye, krew, kubecolor, kubescape, and pluto for advanced cluster management, scanning, and lints (see [Productivity Tools Guide](08-docs/kubernetes-productivity-tools.md))

## Repo layout

```
01-cluster/       Minikube + Colima bootstrap, namespaces
02-app/           Flask app, Dockerfile, k8s manifests, ingress
03-monitoring/    kube-prometheus-stack install
04-n8n/           n8n Deployment (Postgres-backed) + ingress
05-ai/            AI bridge (FastAPI): prompt + guardrail + kubectl execution
06-automation/    n8n workflow JSON (3-step: suggest → confirm → execute)
07-guardrails/    Deterministic command filter. rules.yaml + tests. The most important folder.
08-docs/          Architecture, runbook, demo script
09-database/      Bitnami Postgres Helm chart + per-app Secrets
10-loadbalancer/  MetalLB install + IPAddressPool + L2Advertisement
11-security/      PSS namespace labels, NetworkPolicies, ResourceQuotas, LimitRanges
12-scaling/       HPAs (real-app, ai-bridge) + PDBs
13-ci-cd/         GitHub Actions workflow + ArgoCD notes
14-uptime/        Uptime Kuma — black-box uptime monitoring + status page
```

## Bring-up order

Follow `08-docs/runbook.md`. Short version:

1. `01-cluster/start.sh` — Minikube up, namespaces created
2. `09-database/install.sh` — Postgres, before anything that needs a DSN
3. `10-loadbalancer/install.sh` — MetalLB, before ingress is useful
4. `03-monitoring/install.sh` — Prometheus + Grafana, before workloads
5. `11-security/` — PSS + NetworkPolicies + Quotas, before workloads
6. `02-app/deploy.sh` — Flask app
7. `04-n8n/deploy.sh` — n8n
8. `07-guardrails/` — `pytest -q` must be green
9. `05-ai/deploy.sh` — AI bridge Deployment
10. `06-automation/` — import workflow, create `KUBEAI_BRIDGE_TOKEN` in n8n Variables
11. `12-scaling/` — HPAs + PDBs
12. `13-ci-cd/` — wire up on push
13. `14-uptime/install.sh` — Uptime Kuma status page

## Non-negotiables

- Every `kubectl` call goes through the guardrail. No exceptions.
- Destructive verbs (`delete`, `drain`, `cordon`, `scale --replicas=0`) are denied by default.
- Anything touching `kube-system`, `kube-public`, or `kube-node-lease` is denied.
- Dry-run preview first. Execution requires a single-use confirmation token from `/confirm`.
- Bridge's RBAC is namespace-scoped for mutations. Cluster-wide reads only.
- Every namespace has a default-deny NetworkPolicy with explicit allows.

## Goal

Real-world platform engineering + AI-driven operations. Demo-ready, safe enough to actually use, and structured so every design decision has an interview-grade answer in `08-docs/architecture.md`.
