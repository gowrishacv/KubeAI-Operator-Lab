# Nginx via Helm

The Minikube `ingress` addon ships an nginx-ingress controller already. If you want to manage it with Helm instead (closer to what you'd do in AKS):

## Disable the addon first

```bash
minikube -p kubeai addons disable ingress
```

## Install via Helm

```bash
helm repo add ingress-nginx https://kubernetes.github.io/ingress-nginx
helm repo update

helm upgrade --install ingress-nginx ingress-nginx/ingress-nginx \
  --namespace ingress-nginx --create-namespace \
  --set controller.service.type=NodePort \
  --set controller.metrics.enabled=true \
  --set controller.podAnnotations."prometheus\.io/scrape"=true \
  --set controller.podAnnotations."prometheus\.io/port"=10254
```

## Why this matters for KubeAI

The assistant will frequently answer questions like "is the ingress healthy" or "why is real-app returning 502". If the ingress controller exposes Prometheus metrics, the AI bridge can pull request rate / error rate directly and quote real numbers rather than hallucinating.

## AKS note

On AKS, prefer the Azure-managed ingress (Application Gateway for Containers) or the `web_application_routing` add-on. Don't run two ingress controllers in production.
