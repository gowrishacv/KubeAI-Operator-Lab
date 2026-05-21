# 03-monitoring

kube-prometheus-stack: Prometheus + Grafana + Alertmanager + node-exporter + kube-state-metrics, all in one Helm install.

## Install

```bash
chmod +x install.sh
./install.sh
```

The script prints the Grafana port-forward command and admin password at the end.

## What's tuned for Minikube

`values.yaml` disables scraping of components Minikube doesn't expose (`kube-controller-manager`, `kube-scheduler`, `kube-etcd`, `kube-proxy`). Without that, the install complains loudly with failing targets.

Retention is set to 3 days. Plenty for a lab, absurdly low for prod.

## Adding real-app metrics

`servicemonitor-real-app.yaml` is a stub. Before applying it, add the Prometheus Flask exporter:

```python
# in requirements.txt
prometheus-flask-exporter==0.23.0

# in app.py
from prometheus_flask_exporter import PrometheusMetrics
metrics = PrometheusMetrics(app)
```

Then add `- name: metrics` (port 8080, path `/metrics`) to the Service, rebuild the image, and apply the ServiceMonitor.

## Why Prometheus matters for the AI layer

The assistant gets a lot smarter when it can query Prometheus directly. Instead of "something is wrong with real-app" you get "real-app p99 latency is 850ms over the last 5 minutes, up from 120ms". The AI bridge will support a `prometheus_query` tool that the LLM can call, alongside `kubectl`.
