#!/usr/bin/env bash
# 01-cluster/start.sh
# Bring up Minikube on Colima with enough headroom for Prometheus + n8n + AI bridge.
set -euo pipefail

PROFILE="${MINIKUBE_PROFILE:-kubeai}"
CPUS="${MINIKUBE_CPUS:-4}"
MEMORY="${MINIKUBE_MEMORY:-6144}"
DISK="${MINIKUBE_DISK:-40g}"
K8S_VERSION="${K8S_VERSION:-v1.29.4}"

echo "==> Checking Colima"
if ! command -v colima >/dev/null; then
  echo "Colima not found. Install with: brew install colima" >&2
  exit 1
fi

if ! colima status >/dev/null 2>&1; then
  echo "==> Starting Colima (Docker runtime)"
  colima start --cpu 4 --memory 8 --disk 60 --runtime docker
fi

echo "==> Starting Minikube profile '${PROFILE}'"
minikube start \
  --profile "${PROFILE}" \
  --driver=docker \
  --cpus="${CPUS}" \
  --memory="${MEMORY}" \
  --disk-size="${DISK}" \
  --kubernetes-version="${K8S_VERSION}" \
  --addons=metrics-server,ingress

kubectl config use-context "${PROFILE}"

echo "==> Creating base namespaces"
kubectl apply -f "$(dirname "$0")/namespaces.yaml"

echo "==> Cluster info"
kubectl get nodes -o wide
kubectl get ns

echo "==> Done. Next: ../02-app/deploy.sh"
