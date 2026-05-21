# KubeAI Operator Lab. Architecture

Interview-grade narrative. Read top to bottom and you should be able to whiteboard the whole thing.

---

## 1. Problem

SREs and platform engineers spend a large slice of their day translating intent ("is the payments pod flapping?", "scale the web tier to 6") into kubectl. The translation is mechanical, the execution is risky, and the audit trail is often a shell history file.

What we want:

1. Natural language in, correct kubectl out.
2. Humans approve every mutation. No silent changes.
3. A deterministic policy layer that does not depend on the LLM getting it right.
4. Observable end to end. Metrics on what was asked, allowed, denied, executed.
5. Runs on a laptop for the lab, but the same shape scales to a real cluster.

What we explicitly do not want:

1. A tool that types `kubectl delete ns production` because a model hallucinated.
2. A tool that requires sending cluster state to an external API.

## 2. Approach in one sentence

A local LLM proposes a single kubectl command. A deterministic guardrail re-derived from a YAML policy file approves or rejects it. A narrowly-scoped ServiceAccount inside the cluster executes it. A human is in the loop for every mutation. Everything is observable.

## 3. Stack and why each piece is there

| Layer | Tool | Why this one |
|---|---|---|
| Cluster | Minikube on Colima | Closest local analogue to a managed k8s. Same APIs as AKS/EKS. Swap Minikube for AKS and nothing else changes. |
| Ingress | ingress-nginx + MetalLB | MetalLB gives a real `LoadBalancer` service on bare metal. No `minikube tunnel` hacks. Matches how a cloud LB looks to the cluster. |
| Workload | Flask + Gunicorn | Representative of a realistic microservice. Has `/metrics` so it shows up in Prometheus. |
| DB | Bitnami PostgreSQL | Shared single instance, two logical DBs (`n8n`, `realapp`). Realistic pattern for small teams. Production would split. |
| Automation | n8n (Postgres-backed) | Visual workflow, webhook-native. SQLite backend would not survive restart. |
| AI bridge | FastAPI + httpx, in-cluster | Thin HTTP wrapper that owns the prompt, the guardrail, the kubectl execution, and the approval-token state. |
| LLM | Ollama (native API) and LM Studio (OpenAI-compatible) | Both host-resident, reachable via `host.minikube.internal`. Backend is switchable via `LLM_BACKEND` env var. |
| Guardrail | Python module + `rules.yaml` | Deterministic. Unit-tested. No LLM in the decision path for "allowed". |
| Monitoring | kube-prometheus-stack | Prometheus + Grafana + Alertmanager + kube-state-metrics + node-exporter in one chart. |
| CI/CD | GitHub Actions + GHCR + ArgoCD | Pytest for guardrail, kubeconform for manifests, Trivy for image scan, buildx for image push, ArgoCD for sync. |
| Security | Pod Security Standards + NetworkPolicies + RBAC | Three orthogonal controls. Each closes a different class of mistake. |

## 4. Data flow (three-step approval)

The flow has three legs, each a distinct HTTP round trip. The approval is not decorative. It is enforced by a short-lived single-use token.

```
          ┌────────┐
  NL ───▶ │  n8n   │────────────────▶ POST /suggest ────┐
          └────────┘                                    │
                                                        ▼
                                               ┌─────────────────┐
                                               │  AI bridge       │
                                               │                  │
                                               │  ┌────────────┐  │
                                               │  │ LLM prompt │──┼─▶ Ollama or LM Studio
                                               │  └────────────┘  │
                                               │         │        │
                                               │         ▼        │
                                               │   ┌──────────┐   │
                                               │   │ Guardrail│   │  rules.yaml
                                               │   └──────────┘   │
                                               └───────┬──────────┘
                                                       │
                                                       ▼
                                                  allowed? + preview
                                                       │
                              ◀────────────── return to user
                                                       │
                          user clicks Approve          │
                                                       ▼
          ┌────────┐                          POST /confirm
          │  n8n   │───────────────────────────▶ guardrail again
          └────────┘                                   │
                                                       ▼
                                           confirmation_token (TTL 120s)
                                                       │
                              ◀────────────── executable_command + token
                                                       │
                                        POST /execute (with token)
                                                       │
                                                       ▼
                                          subprocess kubectl
                                                       │
                                                       ▼
                                                  Kubernetes
```

Three legs, three reasons:

1. `/suggest` is a read-only shape check. No side effects. Safe to call on every keystroke if you wanted.
2. `/confirm` mints a one-shot token. The token is the proof of human intent.
3. `/execute` requires that token. No token, no execution. Token expires in 120s. Single-use.

## 5. Trade-offs. Things I picked, and what I gave up

### Local LLM over a hosted API

Won: cost, latency (<2s on M-series for 8B models), no data leaving the machine. Every pod name and log line stays local.

Lost: raw quality. An 8B model is good at "list pods in kubeai-app" and decent at "show me pods with CrashLoopBackOff in kubeai-app". It is bad at multi-step reasoning. The guardrail carries the weight when the model is shaky.

### Deterministic guardrail over LLM-as-judge

Won: predictability, testability, and a real audit trail. `rules.yaml` is a flat policy you can diff.

Lost: expressiveness. The guardrail doesn't understand intent, only shape. "Scale the payments deployment to zero" has the same shape as "scale the web deployment to zero"; the guardrail relies on namespace and resource allowlists, not semantic understanding.

### In-cluster bridge over n8n calling kubectl

Won: n8n doesn't need a ServiceAccount or a kubectl binary. Execution is colocated with the guardrail. One trust boundary instead of two.

Lost: a little setup complexity. The bridge needs its own image, RBAC, and Deployment.

### Three-step approval over two-step

Won: every mutation is gated by a token that proves a human clicked. Replays can't slip through. A compromised n8n can't execute arbitrary commands without going through `/confirm`.

Lost: one extra hop. Worth it.

### Shared Postgres, two logical DBs

Won: one instance to operate, backup, and monitor. Realistic for small teams.

Lost: blast radius. A bad query on the `n8n` DB can starve the `realapp` DB on the same box. Documented when to split.

### MetalLB L2 over BGP

Won: works on a laptop. Zero router config.

Lost: L2 concentrates traffic on the elected node. BGP spreads it. Fine for a lab, wrong at scale.

### Static rules over learned rules

The guardrail rules are hand-written in `07-guardrails/rules.yaml`. Could we learn them from cluster events? Maybe. Not without adding a feedback loop and a new failure mode. Deferred.

## 6. Scaling

Horizontal scaling is handled at three layers.

**App tier** (`real-app` in `kubeai-app`). HPA v2 with asymmetric `behavior`: scale up fast (every 15s, double-or-plus-2), scale down slow (5-minute stabilization window). Min 2, max 8. CPU target 70%, memory 80%. PDB `minAvailable: 1` to survive node drains.

**AI bridge** (in `kubeai-ai`). HPA v2, min 1, max 3, CPU 60%. The bridge is stateless for `/suggest` but holds process-local confirmation tokens. If a pod dies between `/confirm` and `/execute`, the user re-approves. Acceptable for a lab; in prod, tokens would move to Redis with TTL.

**Automation** (n8n). Single replica. PDB `minAvailable: 0` because it's stateful (Postgres-backed) and we accept a restart window during node drain. Horizontal scale would require queue mode + Redis, which is a different deployment shape.

**Cluster**. Minikube is single-node. On AKS, the HPAs would drive the cluster autoscaler via pending pods. The shape of the app is already right for that.

## 7. Failure modes and how we handle them

| Failure | Detection | Handling |
|---|---|---|
| Model returns non-JSON | `json.loads` raises in bridge | 500 with raw output. n8n surfaces error. User retries. |
| Model hallucinates a namespace | Guardrail namespace allowlist | Denied with reason. No retries. |
| Model hallucinates a destructive verb | Guardrail denied_verbs | Denied with reason. |
| Jailbreak slips a denied verb through | Re-check at `/confirm`, RBAC at the API server | Three layers have to fail simultaneously. |
| LLM backend down | bridge timeout (60s) | 502. n8n surfaces error. Swap backend via `LLM_BACKEND` env var, no code change. |
| Bridge pod restarts between `/confirm` and `/execute` | Token lookup fails | 403 with "token expired or invalid". User re-approves. |
| n8n pod compromised | NetworkPolicy and absence of RBAC | n8n has no cluster credentials. It can only call the bridge, which requires the shared secret token and then still enforces the guardrail. |
| Postgres loss | Liveness probe fails, n8n restarts | n8n loses workflow state. Postgres has a PVC; restore from snapshot in prod. |
| NetworkPolicy regression blocks legitimate traffic | Liveness/readiness fail | Rollback the policy. Policies are in git. |
| Prompt regression ships bad completions | Regression suite in CI | Guardrail unit tests run on every PR. Block merge on red. |

## 8. Observability

**Metrics**. Every component exposes `/metrics` in Prometheus format. The app uses `prometheus-flask-exporter`. The bridge ships hand-rolled counters for `suggest_total`, `allowed_total`, `denied_total`, `executed_total`, and `execute_errors_total`, labeled by verb. kube-state-metrics covers pods, deployments, HPAs, and PDBs.

**Dashboards**. Grafana comes with kube-prometheus-stack's default dashboards. A custom "KubeAI Operations" dashboard shows: requests per minute at `/suggest`, deny rate, top denied reasons, execute latency p50/p95, and LLM backend error rate.

**Alerts**. `HighDenyRate` (guardrail denies >30% over 15 minutes, possible prompt regression). `LLMBackendDown` (bridge returns 502 repeatedly). `ExecuteFailureSpike` (execute errors >5% over 5 minutes). Alerts fire to Alertmanager; in prod, route to PagerDuty.

**Logs**. Structured JSON from the bridge. Every request has a correlation ID that flows `n8n → bridge → kubectl subprocess → response`. In prod, Loki or Elastic.

**Traces**. Not built. OpenTelemetry would add cross-hop traces for `/suggest → LLM → guardrail → /confirm → /execute`. Reasonable v2.

## 9. Security posture

Three layers. Each closes a different class of mistake.

**Pod Security Standards**. Every namespace is labeled. `kubeai-app` and `kubeai-ai` are `restricted`: non-root, read-only root FS, seccomp `RuntimeDefault`, no privileged, all capabilities dropped. `kubeai-monitoring` and `kubeai-automation` are `baseline` because upstream charts still need a few relaxations.

**NetworkPolicies**. Every namespace has a default-deny ingress/egress. Explicit allows:

- `ingress-nginx` → `real-app` in `kubeai-app`.
- `real-app` → `postgres` in `kubeai-data`.
- `n8n` → `ai-bridge` in `kubeai-ai` + `postgres` in `kubeai-data`.
- `ai-bridge` → the Kubernetes API server + host LLM endpoints.
- All namespaces → kube-dns.

If n8n is compromised, it cannot talk to the API server, cannot talk to Postgres as anything but its assigned user, cannot reach the internet. It can reach the bridge, which still requires the shared token.

**RBAC**. The bridge has a `ClusterRole` for reads (`get`, `list`, `watch` on pods, services, deployments, namespaces). It has a namespace-scoped `Role` in `kubeai-app` for mutations (`scale`, `rollout restart`, `delete pod`). Outside `kubeai-app`, it cannot mutate anything even if the guardrail is bypassed.

**Secrets**. `KUBEAI_BRIDGE_TOKEN` is a shared secret between n8n and the bridge. Rotated by updating two Secrets and restarting two Deployments. In prod, move to External Secrets Operator backed by Azure Key Vault or AWS Secrets Manager.

**Authentication at the edge**. Not built. The lab trusts anyone who can reach n8n's webhook. Prod would front n8n with an identity-aware proxy (oauth2-proxy + an IdP) and the bridge would receive signed user assertions.

## 10. Cost

The lab runs on one laptop. Zero cloud spend. The shape of the cost equation on AKS:

- 3-node AKS (Standard_D4s_v5) running 24/7: roughly $400–$500/month.
- Managed Postgres (B2ms): roughly $70/month.
- Hosted LLM endpoint in place of Ollama would dwarf the above on volume. A 100 QPS `/suggest` load on Anthropic Sonnet would run into the thousands per month. Local Ollama costs zero tokens.
- Storage: modest. PVCs for Postgres, Prometheus, and Grafana are single-digit GB.

Optimizations that matter before worrying about compute: image size (the bridge image is kubectl-heavy; a `distroless` base would cut 150MB), HPA floor of 2 on `real-app` and 1 on `ai-bridge` (right-sized for a lab), and Prometheus retention (15 days by default; 7 days cuts storage roughly in half).

## 11. What I did not build, and what v2 would add

| Feature | Why deferred | When it becomes real |
|---|---|---|
| Chat memory across turns | Adds state, vector store, privacy | When operators say "I keep re-explaining context" |
| Auto-remediation | Requires confidence scoring + rollback harness | After six months of human-in-the-loop data |
| Multi-cluster | One context, one cluster in v1 | When a second cluster exists |
| External IdP | Lab trusts the LAN | Day one of a shared env |
| Redis-backed tokens | Process-local is fine for a lab | When the bridge runs >1 replica and token loss on pod restart becomes annoying |
| OpenTelemetry traces | Logs + correlation IDs are enough at this scale | When diagnosing cross-hop latency gets painful |

## 12. If an interviewer pushes on any of this

**"Why not LangChain / LangGraph / an agent framework?"**
The bridge is 200 lines. A framework would replace 100 of those with framework code and add a dependency surface. When the shape of the problem is "one HTTP call in, structured JSON out, deterministic guardrail", a framework buys nothing.

**"What happens when the model is wrong?"**
Three things in order: the guardrail denies, the human doesn't approve, the RBAC refuses. Three independent layers have to fail simultaneously for a bad command to execute.

**"How do I trust the guardrail?"**
It's a Python module with 21 unit tests covering verb allowlists, namespace allowlists, denied flags, resource name regex, and dry-run requirement for mutations. Tests run on every PR. The rules themselves are data (`rules.yaml`), reviewed like any other code change.

**"What's the blast radius if everything fails?"**
Namespace `kubeai-app`. The bridge's Role is scoped to exactly that namespace. Cluster-wide, it's read-only.

**"How would you productionize this?"**
Five things. External IdP at the edge. External Secrets Operator for token rotation. Redis for confirmation tokens. Promote guardrail rules through staging/prod envs. Add OpenTelemetry traces across the three hops. That's the list.
