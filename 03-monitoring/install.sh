#!/usr/bin/env bash
# 03-monitoring/install.sh
# kube-prometheus-stack via Helm. Grafana + Prometheus + Alertmanager in one shot.
set -euo pipefail

NS="kubeai-monitoring"
RELEASE="kps"
HERE="$(cd "$(dirname "$0")" && pwd)"

echo "==> Adding Helm repo"
helm repo add prometheus-community https://prometheus-community.github.io/helm-charts >/dev/null
helm repo update >/dev/null

echo "==> Installing kube-prometheus-stack into ${NS}"
helm upgrade --install "${RELEASE}" prometheus-community/kube-prometheus-stack \
  --namespace "${NS}" \
  --create-namespace \
  --values "${HERE}/values.yaml" \
  --wait

echo "==> Waiting for Grafana"
kubectl -n "${NS}" rollout status deploy/${RELEASE}-grafana --timeout=180s || true

echo
echo "==> Access Grafana:"
echo "    kubectl -n ${NS} port-forward svc/${RELEASE}-grafana 3000:80"
echo "    Open http://localhost:3000"
echo "    User:     admin"
echo "    Password: $(kubectl -n ${NS} get secret ${RELEASE}-grafana -o jsonpath='{.data.admin-password}' | base64 -d)"
echo
echo "==> Access Prometheus:"
echo "    kubectl -n ${NS} port-forward svc/${RELEASE}-kube-prometheus-prometheus 9090:9090"
