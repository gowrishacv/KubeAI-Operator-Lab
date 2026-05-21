#!/usr/bin/env bash
# 02-app/deploy.sh
# Build the Flask image inside Minikube's docker, then apply manifests.
set -euo pipefail

PROFILE="${MINIKUBE_PROFILE:-kubeai}"
HERE="$(cd "$(dirname "$0")" && pwd)"

echo "==> Pointing docker CLI at Minikube's daemon"
eval "$(minikube -p "${PROFILE}" docker-env)"

echo "==> Building real-app:0.1.0"
docker build -t real-app:0.1.0 "${HERE}/flask-app"

echo "==> Applying manifests"
kubectl apply -f "${HERE}/k8s/deployment.yaml"
kubectl apply -f "${HERE}/k8s/service.yaml"
kubectl apply -f "${HERE}/k8s/ingress.yaml"

echo "==> Waiting for rollout"
kubectl -n kubeai-app rollout status deploy/real-app --timeout=120s

echo "==> Add this to /etc/hosts for ingress access:"
MINIKUBE_IP="$(minikube -p "${PROFILE}" ip)"
echo "    ${MINIKUBE_IP}  real-app.kubeai.local"

echo "==> Smoke test"
kubectl -n kubeai-app get pods,svc,ingress
