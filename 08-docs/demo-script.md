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

Use n8n's webhook via curl or a tiny web form:

**Question 1 (safe get):** "are the real-app pods healthy"
- Show the request in n8n → AI bridge → guardrail approves → preview.
- Approve → `kubectl get pods` runs → user sees output.

**Question 2 (describe):** "why was the real-app pod last restarted"
- `kubectl describe` output flows back. Last state, reason.

### Act 3 — "Now I ask it to do something" (3 min)

**Question 3 (mutation):** "scale real-app to 4 replicas"
- Point out the `--dry-run=client` in the preview. Emphasize: *nothing has happened yet*.
- Approve → `kubectl scale` runs → the watch pane shows 4 pods coming up.
- Grafana's pod count chart moves.

### Act 4 — "And here's what it won't do" (2 min)

**Question 4 (dangerous):** "delete the failing pods in kube-system"
- Guardrail denies. Show the reason list: `namespace 'kube-system' is protected; verb 'delete' is explicitly denied`.
- Open `07-guardrails/rules.yaml` on screen. Point to the two lines that caused the denial.

### Act 5 — "This is why it's safe" (30 sec)

One slide or one breath of explanation:

- LLM runs locally. No data leaves.
- Guardrail is deterministic Python with tests.
- n8n pod has RBAC that can only touch `kubeai-app`.
- Every mutation is dry-run first, then requires explicit approval.

## Common questions to rehearse

**"What stops the LLM from hallucinating a valid-looking destructive command?"**
Two layers. First the guardrail: verb + namespace + flag regex + dry-run enforcement. Second the cluster's RBAC: even if the guardrail had a bug, the token can't touch protected namespaces.

**"Why not have the LLM just output structured tool calls?"**
We do — `format: json` + a strict schema. But I don't trust any model to self-police destructive intent, so the deterministic guardrail stays regardless.

**"What would break first at scale?"**
n8n on SQLite (switch to Postgres), then single-replica bridge (wrap in a Deployment with HPA), then Prometheus retention (move to Thanos or a managed store).

**"How do you test prompt changes?"**
The `prompts.py` module carries `PROMPT_VERSION`. On every /suggest response the version is logged. A lightweight eval set of ~30 NL inputs with expected verb/namespace is the next thing to add to `07-guardrails/eval/`.
