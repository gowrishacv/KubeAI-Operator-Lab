# 02-app

A minimal Flask service called `real-app`. Tiny on purpose. Its job is to give the AI assistant something real to inspect, scale, describe, and debug.

## Layout

```
flask-app/      app.py, Dockerfile, requirements
k8s/            deployment, service, ingress
helm/           notes for running nginx-ingress via Helm
deploy.sh       build image into Minikube + apply manifests
```

## Endpoints

- `GET /`        service identity
- `GET /healthz` liveness/readiness probe
- `GET /work`    burns CPU. Good for HPA demos.
- `GET /boom`    returns 500 on purpose. Good for "why is my pod failing" demos.

## Run

```bash
chmod +x deploy.sh
./deploy.sh
```

Then:

```bash
curl http://real-app.kubeai.local/
```

If DNS isn't wired up, use `minikube service -n kubeai-app real-app` for a direct port-forward.

## Why this design

The AI assistant will be asked to do things like "scale real-app to 5 replicas" or "restart real-app". Having a dedicated `kubeai-app` namespace with one well-known Deployment/Service keeps the guardrail rules simple: "allow mutations in `kubeai-app`, deny everywhere else".
