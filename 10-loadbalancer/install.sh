#!/usr/bin/env bash
# 10-loadbalancer/install.sh
# MetalLB gives bare-metal clusters (and Minikube) real LoadBalancer Services.
# That means you get a proper EXTERNAL-IP from `kubectl get svc`, not a NodePort.
# Mirrors the cloud experience so the rest of the lab uses Service type=LoadBalancer.
set -euo pipefail

PROFILE="${MINIKUBE_PROFILE:-kubeai}"
HERE="$(cd "$(dirname "$0")" && pwd)"

echo "==> Installing MetalLB"
kubectl apply -f https://raw.githubusercontent.com/metallb/metallb/v0.14.8/config/manifests/metallb-native.yaml

echo "==> Waiting for controller + speaker"
kubectl -n metallb-system rollout status deploy/controller --timeout=180s
kubectl -n metallb-system wait --for=condition=Ready pod -l component=speaker --timeout=180s

# Pick an IP range inside Minikube's Docker network.
# 'minikube ip' returns something like 192.168.49.2 — we allocate .200-.250.
MINIKUBE_IP="$(minikube -p "${PROFILE}" ip)"
NETWORK_PREFIX="$(echo "${MINIKUBE_IP}" | awk -F. '{print $1"."$2"."$3}')"
POOL_START="${NETWORK_PREFIX}.200"
POOL_END="${NETWORK_PREFIX}.250"

echo "==> Configuring address pool ${POOL_START}-${POOL_END}"
cat <<EOF | kubectl apply -f -
apiVersion: metallb.io/v1beta1
kind: IPAddressPool
metadata:
  name: kubeai-pool
  namespace: metallb-system
spec:
  addresses:
    - ${POOL_START}-${POOL_END}
---
apiVersion: metallb.io/v1beta1
kind: L2Advertisement
metadata:
  name: kubeai-l2
  namespace: metallb-system
spec:
  ipAddressPools:
    - kubeai-pool
EOF

echo "==> Done. Services of type=LoadBalancer now get IPs from ${POOL_START}-${POOL_END}."
echo "    See ${HERE}/ingress-nginx-lb.yaml to front the cluster with nginx-ingress as LoadBalancer."
