# 11-security

Defense in depth for the lab. Four pieces:

1. **Pod Security Standards** on every namespace (`namespaces-pss.yaml`)
2. **NetworkPolicies** — default-deny per ns, explicit allows (`networkpolicies.yaml`)
3. **ResourceQuotas + LimitRanges** per ns (`quotas-limits.yaml`)
4. **RBAC** — already in 05-ai/k8s/rbac.yaml (bridge SA). Cross-reference here.

## Apply

```bash
kubectl apply -f namespaces-pss.yaml
kubectl apply -f networkpolicies.yaml
kubectl apply -f quotas-limits.yaml
```

## Why default-deny for NetworkPolicies

Three reasons an interviewer wants to hear:

1. **Blast radius.** A compromised pod in `kubeai-app` should not be able to scan the cluster. Default-deny ensures it can't even make DNS work until you allow it.
2. **Intent is explicit.** Every allow in `networkpolicies.yaml` documents a real dependency. No guessing.
3. **Dev and prod match.** If you only add NetworkPolicies in prod, you spend prod discovering broken paths. Run them in dev too.

## Why baseline PSS on monitoring and data

`restricted` requires non-root, seccomp profile, no capabilities, etc. Prometheus's node-exporter needs `hostPath` and `hostNetwork` to scrape node-level metrics. Bitnami Postgres runs as uid 1001 but doesn't set all of restricted's security fields. `baseline` is honest — it admits these components can't meet `restricted`, while still blocking the dangerous stuff (privileged containers, host namespaces except the ones required, etc).

## Quotas: why these numbers

They're sized for a 4-CPU / 6–8 GB Minikube. Total `requests.cpu` across zones is 5 — leaves headroom for kube-system + MetalLB + ingress-nginx. In a real cluster you'd:

- Size quotas from observed p95 usage.
- Over-commit at 1.5–2x for requests vs capacity.
- Use `Priority Classes` so monitoring doesn't get evicted when app workloads spike.

## Interview talking points

**"What about admission control?"**
PSS is the built-in admission controller for security. For richer policy, use OPA Gatekeeper or Kyverno. Kyverno is easier to write for most teams; Gatekeeper is more expressive (Rego) and the right pick if you already use OPA elsewhere.

**"NetworkPolicies alone?"**
They're L3/L4. For L7 (method, path, header-based auth), add a service mesh like Linkerd or Istio. The lab deliberately stops at NetworkPolicies because that's the ROI line for a four-service setup.

**"Secrets?"**
In-cluster `Secret` objects are base64, not encrypted. Enable etcd encryption at rest (cluster-level), use SealedSecrets or ExternalSecrets + Azure Key Vault CSI driver to keep real secrets out of git. Rotate the KMS key quarterly.

**"Who audits this?"**
`kube-bench` for CIS benchmark, `trivy` or `kubescape` for workload scans in CI. Wire them into the `13-ci-cd` pipeline.
