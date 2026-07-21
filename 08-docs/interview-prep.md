# KubeAI Operator Lab · Interview Prep Guide

> **How to use this file**: Each section maps to a real interview question you will face
> for Platform Engineer, SRE, DevOps, or Cloud-Native Engineer roles.
> Read the "What I built" part first, then memorise the "How to explain it" wording,
> then study the "Follow-up" answers. The goal is to speak fluently about *why* — not just *what*.

---

## 1. "Walk me through your Kubernetes project."

### What I built
An AI-powered Kubernetes operator lab running locally on Minikube + Colima (macOS).
A local LLM (Ollama / LM Studio) proposes a single `kubectl` command in response to
natural language. A deterministic Python guardrail approves or rejects it. A human
approves every mutation via a one-shot token. A scoped ServiceAccount inside the cluster
executes it. Everything is observable via Prometheus + Grafana.

### How to explain it (3-sentence version)
> "I built a local AI-driven Kubernetes operator where natural language questions
> are converted to safe kubectl commands by a local LLM. Before any command executes,
> a deterministic Python guardrail checks it against a YAML policy file — no LLM in the
> decision path. Every mutation requires a single-use approval token from a human, and
> the RBAC ServiceAccount that runs kubectl is namespace-scoped, so even if the guardrail
> is bypassed the blast radius is limited to one namespace."

### The full data flow (whiteboard this)
```
User (NL) → n8n webhook → POST /suggest → AI bridge (FastAPI)
                                              ↓
                                         LLM (Ollama, local)
                                              ↓
                                      Guardrail (Python, rules.yaml)
                                              ↓
                                     allowed? + preview returned to user
                                              ↓
                              Human clicks Approve → POST /confirm
                                              ↓
                                    token minted (TTL 120s, single-use)
                                              ↓
                               POST /execute (with token) → subprocess kubectl
                                              ↓
                                         Kubernetes API
```

---

## 2. "Why a local LLM instead of GPT-4 or Claude?"

### Short answer
Cost, latency, and data residency. An 8B model on an M-series Mac generates a response
in under 2 seconds, costs nothing per query, and keeps every pod name, log line, and
cluster credential off the public internet.

### Honest trade-off to acknowledge
> "Raw quality is lower. The model is good at straightforward queries like 'list pods
> in namespace X' but struggles with multi-step reasoning. The guardrail is designed
> specifically so it doesn't rely on the model getting the command right — it checks
> shape, not intent."

### Interview-grade phrasing
> "I chose a local LLM because cluster state — pod names, secrets, log snippets — is
> sensitive data I don't want leaving the machine. The guardrail compensates for
> quality gaps. If I were building for a team that needed higher accuracy, I would use
> a hosted model but send only the sanitised natural-language query, never raw cluster
> output."

---

## 3. "Explain the guardrail. How does it work?"

### Architecture
- Single Python class: `Guardrail.check(command: str) → Decision`
- Policy is loaded from `rules.yaml` — a flat YAML file reviewed like code
- **Default deny**: a command is approved only if ALL checks pass
- No LLM, no network calls — pure Python, testable, deterministic

### Five checks (in order)
| # | Check | Example denial |
|---|---|---|
| 1 | Verb allowlist/blocklist | `exec`, `delete`, `drain`, `cordon` always denied |
| 2 | Namespace allowlist + blocklist | `kube-system`, `kube-public`, `default` are protected |
| 3 | Resource allowlist | Only `pods`, `deployments`, `services`, `configmaps`, etc. |
| 4 | Denied flag patterns | `--all-namespaces`, `-A`, `--force`, `--grace-period=0`, `--as`, `--kubeconfig` |
| 5 | Dry-run requirement | Any mutating verb must include `--dry-run=client` on first pass |

### How to explain it
> "The guardrail is a Python module with a `check()` method that returns a `Decision`
> dataclass — `allowed: bool`, the verb, namespace, resource, and a list of reasons.
> The policy lives in `rules.yaml`. I deliberately kept LLM out of the decision path
> because LLM-as-judge introduces a second model that can hallucinate its own approvals.
> The guardrail is 21 unit tests that run on every PR — if tests are red, the merge
> is blocked."

---

## 4. "Why three HTTP steps for approval, not two?"

### The three steps
1. **`/suggest`** — read-only shape check. No side effects. Returns the proposed command and guardrail verdict.
2. **`/confirm`** — mints a single-use token (128-bit random, TTL 120s). Proof that a human clicked.
3. **`/execute`** — requires the token. No token, no execution. Token expires. Cannot replay.

### Why not just suggest + execute?
> "If I collapsed confirm into execute, a compromised n8n could execute an arbitrary
> approved command by crafting a direct POST to `/execute`. The separate `/confirm` step
> means n8n must make a round trip that the human sees — and the token only proves that
> *this specific command* was approved at *this specific time*. A replay attack after
> 120 seconds gets a 403."

### What you give up
One extra HTTP hop. Worth it for the human-in-the-loop guarantee.

---

## 5. "What are the security layers?"

### The three independent layers
```
Layer 1: Guardrail (Python, deterministic)
  → blocks bad verb/namespace/flag shape before LLM output reaches kubectl
  → testable, unit-tested, no LLM in decision

Layer 2: Human approval token
  → single-use, 128-bit, TTL 120s
  → proves a human approved this specific command at this specific time

Layer 3: Kubernetes RBAC (namespace-scoped)
  → ai-bridge ClusterRole: get/list/watch only (reads anywhere)
  → ai-bridge Role in kubeai-app: patch/update deployments + configmaps
  → even if layers 1 and 2 fail, the API server refuses mutations outside kubeai-app
```

### Pod Security Standards
| Namespace | Enforce level | Why |
|---|---|---|
| kubeai-app | restricted | Our workloads, full control |
| kubeai-ai | restricted | ai-bridge, full control |
| kubeai-monitoring | baseline | upstream kube-prometheus-stack needs relaxed caps |
| kubeai-automation | baseline | n8n upstream chart requirements |

### NetworkPolicies
- Every kubeai-* namespace starts with **default-deny ingress + egress**
- Explicit allows only:
  - `ingress-nginx → real-app`
  - `real-app → postgres`
  - `n8n → ai-bridge + postgres`
  - `ai-bridge → K8s API server + host LLM port`
  - All namespaces → `kube-dns`
- **n8n has no path to the K8s API server** — can only call the bridge, which still enforces the guardrail

### Key phrase for interviews
> "I have three orthogonal controls. The guardrail stops bad commands before kubectl.
> The approval token proves human intent for mutations. The RBAC limits blast radius
> even if the first two layers fail. For three layers to fail simultaneously, someone
> would need to: (1) craft a command that passes the guardrail, (2) intercept or forge
> a valid token, and (3) also have the ai-bridge ServiceAccount somehow upgraded to
> cluster-admin — which it isn't."

---

## 6. "Why MetalLB instead of minikube tunnel?"

### Short answer
`minikube tunnel` requires a root-privilege background process, pollutes the host with a
persistent sudo session, and dies if you close the terminal. MetalLB gives the cluster
a real `LoadBalancer` service with a stable IP — the same API shape as AKS/EKS.

### L2 vs BGP
- L2 mode: works on a laptop with zero router config. Elected node handles all traffic.
- BGP mode: traffic spreads across nodes via BGP peering. Needs a router that speaks BGP.
- Lab choice: L2. Correct for a laptop, wrong at scale.

### Interview answer
> "MetalLB in L2 mode gives me a real `EXTERNAL-IP` on the ingress-nginx service. When
> I swap Minikube for AKS, nothing in my manifests changes — both have a genuine
> `LoadBalancer` service type. If I ran at scale I'd switch to BGP mode or use a cloud
> LB controller directly."

---

## 7. "Explain your HPA setup."

### real-app HPA (kubeai-app)
```yaml
metrics:
  - cpu: target 70%
  - memory: target 80%
behavior:
  scaleUp:
    stabilizationWindowSeconds: 0      # scale up immediately
    policies: [{ type: Percent, value: 100, periodSeconds: 15 }]
  scaleDown:
    stabilizationWindowSeconds: 300    # 5-min stabilization — avoid flapping
    policies: [{ type: Pods, value: 1, periodSeconds: 60 }]
minReplicas: 2
maxReplicas: 8
```

### ai-bridge HPA (kubeai-ai)
- Min 1, max 3, CPU target 60%
- **Important caveat**: the bridge holds process-local confirmation tokens.
  If a pod restarts between `/confirm` and `/execute`, the token is lost.
  User sees a 403 and re-approves. Acceptable for a lab. In production,
  tokens would move to Redis with TTL.

### PodDisruptionBudgets
- `real-app`: `minAvailable: 1` — never take all pods down during node drain
- `n8n`: `minAvailable: 0` — single replica, accept the restart window

### Interview answer
> "I used asymmetric HPA behavior deliberately — scale up fast, scale down slow.
> Real traffic spikes are sharp; a 15-second scale-up window catches them. Scale-down
> flapping destroys cache warmth and wastes rollout cycles, so I gave it a 5-minute
> stabilization window. The PDB on real-app guarantees at least one pod survives a
> cluster upgrade or node drain."

---

## 8. "What's the observability story?"

### Metrics (Prometheus)
- All components expose `/metrics` in Prometheus format
- `real-app`: `prometheus-flask-exporter` — request rate, latency, status codes
- `ai-bridge`: hand-rolled counters — `suggest_total`, `allowed_total`, `denied_total`,
  `executed_total`, `execute_errors_total`, all labeled by `verb`
- `kube-state-metrics`: pods, deployments, HPAs, PDBs, replica counts

### Grafana dashboards
- kube-prometheus-stack default dashboards (cluster, node, pod overview)
- Custom "KubeAI Operations" dashboard:
  - Requests/min at `/suggest`
  - Deny rate + top denied reasons
  - Execute latency p50 / p95
  - LLM backend error rate

### Alerting
| Alert | Condition | Why |
|---|---|---|
| `HighDenyRate` | Guardrail denies > 30% over 15m | Possible prompt regression |
| `LLMBackendDown` | Bridge returns 502 repeatedly | Ollama stopped or model unloaded |
| `ExecuteFailureSpike` | Execute errors > 5% over 5m | Permission or API server issue |

### Logs
- Structured JSON from the bridge
- Every request gets a correlation ID: `n8n → bridge → kubectl subprocess → response`
- In production: Loki (GitOps-friendly) or Elastic

### What's missing and why
- **OpenTelemetry traces**: deferred. Logs + correlation IDs cover the current
  pain points. Would add OTel when diagnosing cross-hop latency becomes a real need.

---

## 9. "How would you productionize this?"

This is the most common final question. Have a crisp list.

### Five things (memorise this order)
1. **External IdP at the edge** — oauth2-proxy in front of n8n. Every user request
   carries a signed JWT. The bridge receives the user assertion and logs it.

2. **External Secrets Operator** — `KUBEAI_BRIDGE_TOKEN` moves from a base64 Kubernetes
   Secret to Azure Key Vault / AWS Secrets Manager. Rotation is a vault operation, not a
   `kubectl edit secret`.

3. **Redis for confirmation tokens** — tokens are process-local today. With Redis + TTL,
   the bridge can scale to 3+ replicas without token loss on pod restart.

4. **Promote guardrail rules through envs** — `rules.yaml` is promoted like any other
   config: dev → staging → prod, with diff review and CI gates at each boundary.

5. **OpenTelemetry traces** — add cross-hop traces for `/suggest → LLM → guardrail →
   /confirm → /execute`. Needed when diagnosing multi-service latency issues.

---

## 10. "What's the blast radius if everything fails?"

### Worst-case scenario
- Guardrail is bypassed (somehow)
- Token is stolen or forged
- The RBAC still limits what the bridge's ServiceAccount can do

### RBAC blast radius
- **Reads**: anywhere in the cluster (pods, services, deployments, events, nodes)
- **Mutations**: ONLY in `kubeai-app` namespace — `deployments`, `deployments/scale`,
  `configmaps` — via a namespace-scoped `Role`
- Even with cluster-admin of the bridge's SA compromised, mutations outside `kubeai-app`
  are rejected by the API server's RBAC enforcer

### Interview phrasing
> "The blast radius is `kubeai-app`. That's the namespace with the Flask app and its
> ConfigMaps. The bridge cannot delete namespaces, cannot touch `kube-system`, cannot
> drain nodes, cannot create new cluster-level resources. The Role in `kubeai-app` is
> the hard boundary."

---

## 11. "Why FastAPI for the bridge, not Flask?"

### Short answer
- Async by default — `httpx.AsyncClient` for the LLM call, no thread-per-request
- Pydantic models give you free request validation and OpenAPI docs at `/docs`
- `starlette.middleware` for structured request logging is one import

### Honest answer
> "For 200 lines of code either framework works. FastAPI gives async-native LLM calls
> and free schema validation. If the team already owns Flask expertise, Flask + Blueprint
> works identically at this scale."

---

## 12. "Why not LangChain / LangGraph / an agent framework?"

### Exact answer (this comes up constantly)
> "The bridge is 200 lines. A framework would replace 100 of those lines with framework
> code and add a dependency surface — chains, runnables, callbacks, version pinning.
> When the problem is 'one HTTP call in, structured JSON out, deterministic guardrail',
> a framework buys nothing and adds failure modes. I would reconsider if I added chat
> memory, tool-calling, or multi-step agent loops — those are exactly what frameworks
> are designed for."

---

## 13. "Tell me about a design decision you'd change."

### Good honest answer (shows self-awareness)
> "The confirmation token is process-local — stored in a Python dict in the bridge
> process. If the bridge pod restarts between `/confirm` and `/execute`, the token is
> gone and the user gets a 403. I accepted this because the lab runs a single replica.
> In production I'd move tokens to Redis with a 120-second TTL. I'd also add a version
> field to the token so old tokens can't be replayed after a guardrail rules update."

---

## 14. "What's your CI/CD pipeline?"

### GitHub Actions (`.github/workflows/ci.yaml`)
On every push / PR to main:

```
1. pytest -q                    # guardrail tests — fail = block merge
2. kubeconform --kubernetes-version 1.29.4  # validate all YAML manifests
3. trivy image --severity HIGH,CRITICAL     # block on H/C CVEs in bridge image
4. docker buildx build → GHCR              # multi-arch image push
```

### ArgoCD (documented in 13-ci-cd)
- `Application` CRD pointing at the repo + path
- `syncPolicy: automated` with `prune: true` and `selfHeal: true`
- Namespace scoped to `kubeai-*`
- Diff is visible in Argo UI before sync

### Key phrase
> "The guardrail tests run first. They're the most critical check — a green image with
> a broken guardrail is worse than a build failure because it ships silently dangerous
> behavior. Trivy blocks on HIGH/CRITICAL CVEs so we never ship a known-vulnerable
> bridge image."

---

## 15. Real-time Kubernetes Concepts — Quick Reference

These are the building blocks you should be able to explain off the top of your head:

### RBAC (Role-Based Access Control)
```
ServiceAccount → bound to → Role/ClusterRole → via → RoleBinding/ClusterRoleBinding
```
- **Role**: namespace-scoped permissions
- **ClusterRole**: cluster-wide permissions (or reused across namespaces)
- **Key insight**: always use the most narrow scope possible — Role > ClusterRole for workloads

### Pod Security Standards (PSS)
Three levels enforced via namespace labels:
- `privileged` — no restrictions (only for system namespaces)
- `baseline` — blocks most known privilege escalations
- `restricted` — hardened: non-root, read-only FS, seccomp, no caps, no hostPath

### NetworkPolicy
```
Default-deny = no NetworkPolicy exists → all traffic allowed
Add a NetworkPolicy → only the traffic it explicitly allows gets through
```
Critical to know: a NetworkPolicy applies to pods selected by `podSelector`. Traffic
from outside the selection that doesn't match is dropped.

### HPA v2
```
Metrics → metrics-server (CPU/memory) or custom/external metrics adapter
Scale-up threshold: current / target > 1 → add pods
Scale-down: current / target < 1 for stabilizationWindow → remove pods
```

### PodDisruptionBudget (PDB)
Protects workloads during voluntary disruptions (node drain, cluster upgrade):
- `minAvailable: 1` — at least 1 pod always running
- `maxUnavailable: 0` — same effect
- Only applies to voluntary disruptions — node failure bypasses PDB

### Liveness vs Readiness vs Startup probes
| Probe | Failure action | Use case |
|---|---|---|
| Liveness | Restart the container | Detect deadlocks |
| Readiness | Remove from Service endpoints | App not ready to serve |
| Startup | Delay liveness check | Slow-starting apps |

### Resource Requests vs Limits
- **Request**: what the scheduler uses for bin-packing. Pod lands on a node with enough.
- **Limit**: hard cap enforced by cgroups. CPU: throttled. Memory: OOMKilled.
- **Key insight**: set requests = realistic steady-state, limits = burst ceiling. Request ≠ Limit is fine.

### Ingress vs LoadBalancer vs NodePort
| Type | When | Notes |
|---|---|---|
| NodePort | Dev only | Opens a port on every node |
| LoadBalancer | Cloud or MetalLB | Gets a real external IP |
| Ingress | HTTP/HTTPS routing | Requires an ingress controller (nginx, Traefik, etc.) |

---

## 16. Five "Go Deeper" Questions and How to Answer Them

### Q: How do you handle LLM prompt injection?
> "The guardrail is the answer. Even if an attacker manipulates the natural language
> input to make the LLM output a malicious command, the guardrail checks the *output*,
> not the *intent*. A prompt injection that produces `kubectl delete ns kube-system` is
> caught by the namespace blocklist — not because we detected the injection, but because
> the command itself fails guardrail policy."

### Q: What happens if the LLM returns non-JSON?
> "The bridge wraps the LLM call in a try/except around `json.loads`. If parsing fails,
> it returns a 500 with the raw LLM output in the error body. n8n surfaces this to the
> user. The user can retry or rephrase. There is no silent failure — the bridge never
> passes unparseable output to the guardrail."

### Q: How would you add multi-cluster support?
> "The bridge currently holds a single in-cluster kubeconfig (the ServiceAccount token
> mounted at `/var/run/secrets/kubernetes.io/serviceaccount`). For multi-cluster, I'd
> add a `cluster` field to the request payload, maintain a kubeconfig map per cluster
> in a Secret, and scope RBAC to the specific cluster. The guardrail would add a cluster
> allowlist check. Tokens would need to be cluster-namespaced to avoid cross-cluster
> replay."

### Q: How would you add chat memory?
> "Chat memory requires state — specifically, a vector store or a conversation history
> buffer. The simplest addition is a Redis list keyed by session ID that stores the last
> N (user, assistant) turns. The bridge prepends the history to the system prompt before
> calling the LLM. The risk is context window inflation and privacy — old messages might
> contain sensitive pod names or credentials that shouldn't be re-sent indefinitely."

### Q: What's your rollback plan if a bad command executes?
> "First line: `kubectl rollout undo deploy/<name> -n kubeai-app`. The bridge's RBAC
> allows `rollout restart` in kubeai-app, and by extension `rollout undo` which patches
> the same resource. For ConfigMap changes: all ConfigMaps are in git, so reverting is
> `kubectl apply -f` of the previous commit. For anything outside kubeai-app: the bridge
> can't mutate it, so there's nothing to roll back from the bridge's perspective."

---

## Quick-fire answers (30 seconds each)

| Q | A |
|---|---|
| What is a DaemonSet? | A pod that runs on every node (or selected nodes). Used for node agents — log collectors, metrics exporters, CNI plugins. |
| What is a StatefulSet? | Ordered, stable pod identity + persistent volume per pod. Use for databases, Kafka, Zookeeper. |
| What is a headless Service? | `clusterIP: None`. DNS returns individual pod IPs instead of a virtual IP. StatefulSets use this. |
| What is etcd? | The key-value store that backs all Kubernetes state. Cluster dies without it. Never talk to it directly. |
| What is the control plane? | API server + scheduler + controller manager + etcd. Lives on the master node(s). |
| What is the kubelet? | Node agent. Watches the API server for pod assignments, starts/stops containers. |
| What is kube-proxy? | Maintains iptables/ipvs rules for Service-to-pod routing. Runs on every node. |
| What is a ServiceAccount? | An identity for a pod. Used to authenticate against the K8s API server. Distinct from human user accounts. |
| What is IRSA / Workload Identity? | Binding a Kubernetes ServiceAccount to a cloud IAM role. Pod gets cloud credentials without storing them. |
| What is a CRD? | Custom Resource Definition. Extends the K8s API with your own resource types. Used by operators (ArgoCD, cert-manager, etc.). |
| What is an Operator? | A controller that manages a CRD. Encodes operational knowledge (backup, failover, upgrade) as code. |
| What is Helm? | Package manager for K8s. Charts = templated manifests + values file. Releases are tracked in the cluster. |

---

*Last updated: 2026-06-20 · KubeAI Operator Lab*
