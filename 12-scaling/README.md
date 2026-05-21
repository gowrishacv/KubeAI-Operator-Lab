# 12-scaling

HPAs and PDBs. Two levers that cost nothing at lab scale but teach you the reflexes for real clusters.

## Apply

```bash
kubectl apply -f hpa-real-app.yaml
kubectl apply -f hpa-ai-bridge.yaml
kubectl apply -f pdb-n8n.yaml
```

Verify metrics-server is healthy (it's an addon from 01-cluster):

```bash
kubectl top pods -n kubeai-app
```

Then generate load:

```bash
# Install hey if you don't have it: brew install hey
hey -z 60s -c 20 http://real-app.kubeai.local/work
watch 'kubectl -n kubeai-app get hpa real-app'
```

## HPA behavior — why asymmetric

Scale up should be fast (users waiting); scale down should be slow (expensive to re-establish warm caches, connection pools, DB connections). The `behavior` block encodes this:

- `scaleUp`: 0 stabilization, up to +100% per 30s
- `scaleDown`: 300s stabilization, max -50% per 60s

A common mistake is leaving defaults, which gives you oscillation under bursty loads. Saying "I tune scaleDown stabilization to avoid thrash" during an interview is a real signal.

## When HPA on CPU isn't enough

CPU is a proxy, not the real signal. For queue workers, scale on queue depth. For API servers, scale on RPS or p95 latency. The HPA v2 API supports `type: Pods` (custom) and `type: External` (from any Prometheus-adapter-exposed metric).

Example external metric rule (Prometheus Adapter): scale `ai-bridge` on the number of in-flight LLM requests per pod. More honest than CPU because LLM calls are I/O-bound.

## VPA vs HPA

They're not competitors. HPA adjusts replicas; VPA adjusts requests/limits. The gotcha: VPA in "Auto" mode restarts pods to apply new requests — which can thrash. In production most teams use VPA in "Recommender" mode to inform requests, then set them by hand. Combining VPA-Auto with HPA is officially unsupported.

## Cluster Autoscaler (not in this lab)

One level up. When HPAs want more pods than nodes can host, CA spins nodes. On Minikube, there's no CA — the node count is fixed. On AKS/EKS/GKE this is table stakes. Tuning: min/max nodes per nodepool, scale-down-delay-after-add, scale-down-unneeded-time.

## Interview talking points

**"How do you test HPA behavior?"**
Load test + observe. `hey`, `vegeta`, or `k6`. Compare against the HPA's desired replicas over time. Plot it.

**"What if your app scales out but a downstream doesn't?"**
Backpressure. Queue. Circuit-breaker. Your HPA shouldn't be a DDoS weapon against your database.

**"PDB minAvailable vs maxUnavailable?"**
`maxUnavailable: 1` is cleaner when you have N replicas and you want "at most 1 at a time gone." `minAvailable: N-1` is the same idea but breaks if you scale N down. Prefer `maxUnavailable` when replica count changes dynamically (i.e., with HPA).
