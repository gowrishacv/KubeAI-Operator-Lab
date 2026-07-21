# Runbook

Step-by-step bring-up for the full lab (cluster → app → data → monitoring → automation → AI → security → scaling → CI/CD). Assumes macOS. Adapt for Linux as needed.

## Prereqs (one-time)

```bash
brew install colima minikube kubectl helm ollama python@3.12 jq
# Kubernetes productivity tools (k9s, kubectx/kubens, stern, fzf, popeye)
brew install k9s kubectx stern fzf
brew install derailed/popeye/popeye

brew services start ollama
ollama pull llama3.1:8b
```

See [Kubernetes Productivity Tools](kubernetes-productivity-tools.md) for details on using these tools to monitor and manage the lab cluster.

LM Studio is optional. If you want to switch the bridge backend:

```bash
# in the bridge Deployment, set LLM_BACKEND=lmstudio and LM_STUDIO_URL=http://host.minikube.internal:1234
```

## Bring-up order (rationale)

The order matters. Each layer has dependencies on the previous.

```
01-cluster  ──► 09-database ──► 10-loadbalancer ──► 03-monitoring ──► 11-security
                                       │                                   │
                                       ▼                                   ▼
                                   02-app  ──►  04-n8n  ──►  05-ai  ──►  06-automation
                                                                            │
                                                                            ▼
                                                                   12-scaling + 13-ci-cd
```

Why:

1. Cluster comes first, it owns every namespace.
2. Database before app and n8n. Both need a DSN.
3. LoadBalancer before anything with an ingress.
4. Monitoring before workloads, so ServiceMonitors pick up from the moment pods land.
5. Security (PSS + NetworkPolicies + quotas) before workloads, so you're not retrofitting.
6. App + n8n + bridge + workflow, in that order. Each depends on the previous.
7. Scaling (HPAs/PDBs) last among runtime concerns. Meaningful only with real workloads.
8. CI/CD is orthogonal to the bring-up and can run anytime.

## 1. Cluster

```bash
cd 01-cluster
./start.sh
```

Verify:

```bash
kubectl get ns | grep kubeai
# expect: kubeai-ai, kubeai-app, kubeai-automation, kubeai-monitoring, kubeai-data
```

## 2. Database (Postgres)

```bash
cd ../09-database
./install.sh
```

Verify:

```bash
kubectl -n kubeai-data get pods
kubectl -n kubeai-data exec -it postgres-0 -- psql -U postgres -c '\l' | grep -E "n8n|realapp"
```

## 3. LoadBalancer (MetalLB)

```bash
cd ../10-loadbalancer
./install.sh
```

Verify the address pool and the EXTERNAL-IP on the ingress controller:

```bash
kubectl -n metallb-system get ipaddresspool
kubectl -n ingress-nginx get svc
# ingress-nginx-controller should show a real EXTERNAL-IP inside the pool range
```

## 4. Monitoring (kube-prometheus-stack)

```bash
cd ../03-monitoring
./install.sh
```

Port-forward Grafana (password printed by install.sh):

```bash
kubectl -n kubeai-monitoring port-forward svc/kps-grafana 3000:80
```

## 5. Security (PSS + NetworkPolicies + Quotas)

```bash
cd ../11-security
kubectl apply -f namespaces-pss.yaml
kubectl apply -f quotas-limits.yaml
kubectl apply -f networkpolicies.yaml
```

Verify PSS labels:

```bash
kubectl get ns -L pod-security.kubernetes.io/enforce
```

Verify default-deny is in place without breaking DNS:

```bash
kubectl -n kubeai-app run dnscheck --rm -it --image=busybox:1.36 --restart=Never -- nslookup kubernetes.default
```

If this fails, you have a NetworkPolicy bug. Check the kube-dns allow rule.

## 6. App (Flask + real-app)

```bash
cd ../02-app
./deploy.sh
```

Add the host entry it prints:

```bash
INGRESS_IP=$(kubectl -n ingress-nginx get svc ingress-nginx-controller -o jsonpath='{.status.loadBalancer.ingress[0].ip}')
echo "${INGRESS_IP}  real-app.kubeai.local n8n.kubeai.local" | sudo tee -a /etc/hosts
```

Smoke test:

```bash
curl http://real-app.kubeai.local/
curl http://real-app.kubeai.local/metrics | head
```

## 7. n8n (Postgres-backed)

```bash
cd ../04-n8n
./deploy.sh
```

Open http://n8n.kubeai.local. Change the password on first login. Confirm the backend is Postgres, not SQLite:

```bash
kubectl -n kubeai-automation logs deploy/n8n | grep -i "database type"
# expect: Database type: postgresdb
```

## 8. Guardrail tests (local)

```bash
cd ../07-guardrails
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
pytest -q
```

All 21 tests must pass before starting the AI bridge.

## 9. AI bridge (in-cluster)

```bash
cd ../05-ai
./deploy.sh
```

Verify:

```bash
kubectl -n kubeai-ai get pods,svc
kubectl -n kubeai-ai port-forward svc/ai-bridge 8088:8088
# new terminal:
curl -s localhost:8088/healthz
```

Smoke test `/suggest` with the auth header:

```bash
TOKEN=$(kubectl -n kubeai-ai get secret ai-bridge-secrets -o jsonpath='{.data.KUBEAI_BRIDGE_TOKEN}' | base64 -d)
curl -s localhost:8088/suggest \
  -H "X-KubeAI-Token: ${TOKEN}" \
  -H 'content-type: application/json' \
  -d '{"input": "are the real-app pods healthy"}' | jq
```

Expect `allowed: true` and a `kubectl get pods -n kubeai-app ...` command.

## 10. Import the n8n workflow

In n8n: top-right → Import → `06-automation/workflows/nl-to-kubectl.json` → Activate.

Create the `KUBEAI_BRIDGE_TOKEN` variable in n8n **Settings → Variables** with the same value as the bridge Secret.

Test end-to-end:

```bash
# suggest
curl -s http://n8n.kubeai.local/webhook/kubeai \
  -H 'content-type: application/json' \
  -d '{"input": "describe the real-app deployment"}' | jq

# approve (copy the preview_command from above)
curl -s http://n8n.kubeai.local/webhook/kubeai/approve \
  -H 'content-type: application/json' \
  -d '{"command": "kubectl describe deploy/real-app -n kubeai-app --dry-run=client"}' | jq
```

## 11. Scaling (HPAs + PDBs)

```bash
cd ../12-scaling
kubectl apply -f hpa-real-app.yaml
kubectl apply -f hpa-ai-bridge.yaml
kubectl apply -f pdb-n8n.yaml
```

Verify:

```bash
kubectl get hpa -A
kubectl get pdb -A
```

Load test to confirm autoscale:

```bash
kubectl -n kubeai-app run load --rm -it --image=busybox:1.36 --restart=Never -- \
  sh -c 'while true; do wget -q -O- http://real-app/; done'
# in another terminal:
watch kubectl -n kubeai-app get hpa,pods
```

## 12. CI/CD (optional for local, required for a real repo)

```bash
cd ../13-ci-cd
# Check in .github/workflows/ci.yaml — first push triggers it on GitHub
```

For ArgoCD, follow `13-ci-cd/argocd-notes.md`. Shortest path:

```bash
kubectl create ns argocd
kubectl apply -n argocd -f https://raw.githubusercontent.com/argoproj/argo-cd/stable/manifests/install.yaml
kubectl -n argocd rollout status deploy/argocd-server
```

## Teardown

```bash
minikube delete --profile kubeai
colima stop
brew services stop ollama
```

## Common problems

| Symptom | Likely cause | Fix |
|---|---|---|
| MetalLB pods in CrashLoop | memberlist port blocked | Confirm `7946/tcp+udp` open on the host; on Colima, restart with `--network-address` |
| ingress EXTERNAL-IP pending | MetalLB pool range wrong for minikube IP | Re-check `10-loadbalancer/install.sh` output, reapply `IPAddressPool` |
| `nslookup kubernetes.default` fails in any ns | kube-dns NetworkPolicy allow missing | Reapply `11-security/networkpolicies.yaml`, confirm the kube-dns `podSelector` matches |
| n8n restart loop, logs show `getaddrinfo ENOTFOUND postgres` | `db-n8n` Secret missing or wrong | `kubectl -n kubeai-automation get secret db-n8n -o yaml`, recreate via `09-database/secrets.yaml` |
| bridge returns 401 on `/suggest` | Token mismatch between bridge Secret and n8n Variable | Both must equal `n8n-auth`'s `KUBEAI_BRIDGE_TOKEN`; restart both Deployments after rotation |
| bridge returns "model returned non-JSON" | Prompt drift on the model | Re-pull the model; pin a specific tag (`llama3.1:8b-instruct-q4_0`) |
| bridge returns 403 "token expired or invalid" on `/execute` | TTL (120s) elapsed, or bridge pod restarted between `/confirm` and `/execute` | Re-run `/confirm` to mint a fresh token |
| Guardrail blocks a command you expect to pass | Rules too strict | Add a test to `07-guardrails/tests/`, relax `rules.yaml`, re-run `pytest` |
| HPA shows `<unknown>` target | metrics-server not serving | `kubectl top pods -A`; if it errors, kube-prometheus-stack's metrics-server addon isn't wired |
| Pods in `kubeai-app` fail to start with "forbidden: violates PodSecurity" | PSS `restricted` and container requests root or caps | Set `runAsNonRoot: true`, drop caps in the Deployment |
