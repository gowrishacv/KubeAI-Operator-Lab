# Demo script

10-minute walkthrough for a live demo or interview.

## Setup (before the call)

- All layers running (runbook §1–8).
- Three tabs open: Grafana, n8n, terminal.
- `watch -n 1 kubectl get pods -n kubeai-app` in a side pane.

## Story arc

### Act 1 — "Here's a cluster with one app" (90 sec)

- Show Grafana's Kubernetes / Compute Resources / Namespace dashboard for `kubeai-app`.
- `curl http://real-app.kubeai.local/work` a few times. Point out CPU ticking up.

### Act 2 — "Now I ask it questions" (3 min)

Use either the guardrail-protected terminal or the new **Visual Playbook** tab:

**Option A: Simulated/Live Terminal**
- **Question 1 (safe get):** "are the real-app pods healthy"
  - Show the request in terminal → AI bridge translates → guardrail approves → preview.
  - Approve → `kubectl get pods` runs → user sees output.

**Option B: No-Code Visual Playbook Tab**
- Navigate to the **Playbook** tab. Explain: *This represents a production interface built for non-Kubernetes users.*
- Show the **Active Guardrails & Rules** list on the right, which loads dynamically from the backend API.
- Show the **Cluster Event Timeline** showing live, chronological Kubernetes events streaming in real-time.

### Act 3 — "Now I ask it to do something" (3 min)

Demonstrate visual operations with human-in-the-loop validation:

- In the **Playbook** tab, drag the **Scale Web Application** slider to 4 replicas and click **Apply Scaling**.
- Highlight the **KubeAI Agent Validation Overlay**: It translates the visual slider change into `kubectl scale deploy/real-app --replicas=4 -n kubeai-app --dry-run=client`, explains it in plain English, and verifies that the guardrail allowed it.
- Click **Approve & Run**. The log console displays execution success, and the pod count updates live.
- Trigger a rolling restart of the application by clicking the **Restart App** button. Show the rollout status in the logs window.

### Act 4 — "Diagnose and Auto-Heal" (2 min)

**1. Doctor Diagnostics**
- Click **Run Health Diagnostics** under Cluster Doctor. Watch the animated progress bar check namespaces, Postgres status, and pod health.
- Review the generated **Diagnostics Report**. In simulation, it catches a database timeout and recommends a rollout restart as a remedy. In Live Mode, it queries actual pods and alerts if any are failing.

**2. Guardrail Block & Live Rule Modification**
- Click **Purge Inactive Resources**. Point out the visual denial card explaining why the action was blocked (verb `delete` is denied).
- Toggle the **Require Dry-Run for Mutations** switch under Active Guardrails. Show how toggling this dynamically reconfigures the Python guardrails check on the cluster.

### Act 5 — "This is why it's safe" (30 sec)

One slide or one breath of explanation:

- LLM runs locally. No data leaves.
- Guardrail is deterministic Python with tests.
- n8n pod has RBAC that can only touch `kubeai-app`.
- Every mutation is dry-run first, then requires explicit approval.
- Full audit logs are written to PostgreSQL automatically.

## Common questions to rehearse

**"What stops the LLM from hallucinating a valid-looking destructive command?"**
Two layers. First the guardrail: verb + namespace + flag regex + dry-run enforcement. Second the cluster's RBAC: even if the guardrail had a bug, the token can't touch protected namespaces.

**"Why not have the LLM just output structured tool calls?"**
We do — `format: json` + a strict schema. But I don't trust any model to self-police destructive intent, so the deterministic guardrail stays regardless.

**"What would break first at scale?"**
n8n on SQLite (switch to Postgres), then single-replica bridge (wrap in a Deployment with HPA), then Prometheus retention (move to Thanos or a managed store).

**"How do you test prompt changes?"**
The `prompts.py` module carries `PROMPT_VERSION`. On every /suggest response the version is logged. A lightweight eval set of ~30 NL inputs with expected verb/namespace is the next thing to add to `07-guardrails/eval/`.
