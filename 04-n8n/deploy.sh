#!/usr/bin/env bash
# 04-n8n/deploy.sh
set -euo pipefail

PROFILE="${MINIKUBE_PROFILE:-kubeai}"
HERE="$(cd "$(dirname "$0")" && pwd)"

kubectl apply -f "${HERE}/n8n.yaml"
kubectl -n kubeai-automation rollout status deploy/n8n --timeout=180s

MINIKUBE_IP="$(minikube -p "${PROFILE}" ip)"
echo
echo "==> Add to /etc/hosts:"
echo "    ${MINIKUBE_IP}  n8n.kubeai.local"
echo
echo "==> Open http://n8n.kubeai.local"
echo "    User: admin / Password: change-me-in-prod  (change this!)"
