# 14-uptime — Uptime Kuma

Self-hosted uptime monitoring with a real-time status dashboard. Monitors HTTP, TCP, DNS, and more. Runs inside the cluster and checks all lab services from within Kubernetes, validating internal DNS and service connectivity.

## Install

```bash
chmod +x install.sh
./install.sh
```

## Access

```bash
# Option A — direct port-forward
kubectl -n kubeai-uptime port-forward svc/uptime-kuma 3001:3001
open http://localhost:3001

# Option B — via port-forward.sh (starts all services)
./port-forward.sh start
open http://localhost:3001

# Option C — via Ingress (requires port-forward.sh active + /etc/hosts entry)
open http://uptime.kubeai.local
```

On first launch, you'll be prompted to create an admin account.

## Recommended Monitors

Add these in the Uptime Kuma UI after first login:

| Name              | Type | URL / Host                                             | Port  |
|-------------------|------|--------------------------------------------------------|-------|
| real-app          | HTTP | `http://real-app.kubeai.local`                         | —     |
| n8n               | HTTP | `http://n8n.kubeai.local`                              | —     |
| Grafana           | HTTP | `http://kps-grafana.kubeai-monitoring.svc.cluster.local` | 80  |
| Prometheus        | HTTP | `http://kps-kube-prometheus-prometheus.kubeai-monitoring.svc.cluster.local:9090` | — |
| AI Bridge         | HTTP | `http://ai-bridge.kubeai-ai.svc.cluster.local:8088/healthz` | — |

> **Tip**: Uptime Kuma runs inside the cluster, so you can use Kubernetes internal DNS names (`svc.cluster.local`) directly — no need to go through Ingress.

## Persistence

Monitor configuration and history are stored in SQLite at `/app/data` inside the container, backed by a `PersistentVolumeClaim`. The Deployment uses `strategy: Recreate` to ensure only one replica accesses the SQLite file at a time.

If the PVC is not available (e.g., no dynamic provisioner), the install script falls back to `emptyDir` — configuration will be lost on pod restart.

## Alert Integration — n8n Webhook

Uptime Kuma can POST to an n8n webhook when a monitor goes up or down. To wire it up:

1. In n8n, create a new workflow with a **Webhook** trigger node.
   - Method: `POST`
   - Path: `/uptime-alert` (or any name you choose)
   - Copy the webhook URL, e.g. `http://n8n.kubeai.local/webhook/uptime-alert`

2. In Uptime Kuma → **Settings → Notifications → Add Notification**:
   - Type: `Webhook`
   - Post URL: the n8n webhook URL above
   - Request Body: `application/json` (default)
   - Save and test with **Test**.

3. Back in n8n, add downstream nodes (e.g., Slack, email, or a Kubernetes action via the AI bridge).

Example n8n workflow payload from Uptime Kuma:
```json
{
  "heartbeat": {
    "monitorID": 1,
    "status": 0,
    "time": "2024-01-15 10:30:00",
    "msg": "Connection refused"
  },
  "monitor": {
    "name": "real-app",
    "url": "http://real-app.kubeai.local"
  },
  "msg": "real-app went down."
}
```

## Architecture

```
Browser → localhost:3001 (port-forward)
         → uptime-kuma Service (ClusterIP, kubeai-uptime ns)
         → Uptime Kuma Pod (SQLite on PVC at /app/data)
              ↓ HTTP checks every 60s (configurable)
         → real-app.kubeai.local
         → n8n.kubeai.local
         → Grafana (kps-grafana.kubeai-monitoring:80)
         → Prometheus (:9090)
         → AI Bridge (:8088/healthz)
```

## Why Uptime Kuma complements Prometheus

| Concern | Prometheus/Grafana | Uptime Kuma |
|---|---|---|
| Metrics & dashboards | ✅ | ❌ |
| External black-box availability | ❌ | ✅ |
| Status page | ❌ | ✅ |
| Alert routing | Alertmanager | Webhook → n8n |
| Setup complexity | High | Low |

## Troubleshooting

```bash
# Pod not starting
kubectl -n kubeai-uptime get pods
kubectl -n kubeai-uptime describe pod -l app=uptime-kuma
kubectl -n kubeai-uptime logs -l app=uptime-kuma

# PVC stuck in Pending
kubectl -n kubeai-uptime describe pvc uptime-kuma-data

# Re-install from scratch
kubectl delete namespace kubeai-uptime
./install.sh
```
