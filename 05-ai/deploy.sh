#!/usr/bin/env bash
# 05-ai/deploy.sh
# Build the bridge image inside Minikube's docker and apply manifests.
set -euo pipefail

PROFILE="${MINIKUBE_PROFILE:-kubeai}"
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "${HERE}/.." && pwd)"

echo "==> Pointing docker CLI at Minikube's daemon"
eval "$(minikube -p "${PROFILE}" docker-env)"

echo "==> Building kubeai-bridge:0.2.0 (context: repo root, so COPY ../../07-guardrails works)"
# Build from repo root so the Dockerfile can reach both ai-bridge/ and 07-guardrails/
cd "${REPO_ROOT}"
docker build -t kubeai-bridge:0.2.0 -f 05-ai/ai-bridge/Dockerfile .

echo "==> Applying RBAC and manifests"
kubectl apply -f "${HERE}/k8s/rbac.yaml"
kubectl apply -f "${HERE}/k8s/deployment.yaml"
kubectl -n kubeai-ai rollout status deploy/ai-bridge --timeout=180s

echo "==> Smoke test"
kubectl -n kubeai-ai get pods,svc
