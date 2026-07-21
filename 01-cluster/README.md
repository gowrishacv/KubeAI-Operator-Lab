# 01-cluster

Bootstraps Minikube on Colima with the namespaces the rest of the lab expects.

## Prereqs

- Colima (`brew install colima`)
- Minikube (`brew install minikube`)
- kubectl (`brew install kubectl`)
- Helm (`brew install helm`)
- Kubernetes Productivity Tools (`brew install k9s kubectx stern fzf kubecolor kubescape krew`, `brew install derailed/popeye/popeye`, and `brew install FairwindsOps/tap/pluto`)

## Run

```bash
chmod +x start.sh
./start.sh
```

## What it does

1. Ensures Colima is running (Docker runtime).
2. Starts a Minikube profile named `kubeai` with 4 CPU / 8 GB / 40 GB disk.
3. Enables `metrics-server` (so `kubectl top` works) and `ingress` (for n8n + app).
4. Creates four namespaces: `kubeai-app`, `kubeai-ai`, `kubeai-automation`, `kubeai-monitoring`.

## Why separate namespaces

The guardrail uses namespace as its first-line filter. Segmenting by zone means a misbehaving AI request against `kubeai-app` can never reach n8n or the AI bridge itself.

## Teardown

```bash
minikube delete --profile kubeai
```
