#!/usr/bin/env bash
# 11-security/apply.sh
# Apply Pod Security Standards (PSS) namespace labels,
# NetworkPolicies (default-deny), and resource quotas/limits.
# Safe to re-run — all resources are created with --dry-run=client | apply.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"

echo "==> Applying PSS namespace labels"
kubectl apply -f "${HERE}/namespaces-pss.yaml"

echo "==> Applying NetworkPolicies (default-deny)"
kubectl apply -f "${HERE}/networkpolicies.yaml"

echo "==> Applying ResourceQuotas and LimitRanges"
kubectl apply -f "${HERE}/quotas-limits.yaml"

echo "==> Verifying PSS labels"
kubectl get ns -l app.kubernetes.io/part-of=kubeai \
  --show-labels \
  -o custom-columns='NAME:.metadata.name,PSS-ENFORCE:.metadata.labels.pod-security\.kubernetes\.io/enforce' \
  2>/dev/null || kubectl get ns -l app.kubernetes.io/part-of=kubeai

echo "==> Done. Security controls applied."
