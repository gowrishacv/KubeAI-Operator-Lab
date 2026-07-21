#!/usr/bin/env python3
"""
14-uptime/setup-monitors.py
Auto-provisions all KubeAI Lab monitors in Uptime Kuma via its Socket.IO API.

Usage:
    pip install uptime-kuma-api
    python3 setup-monitors.py
    python3 setup-monitors.py --url http://localhost:3001 --user admin --password secret

Requires ./port-forward.sh to be running (Uptime Kuma on localhost:3001).
"""

import argparse
import getpass
import sys

# ── Monitors to create ────────────────────────────────────────────────────────
# Format: dict matching uptime-kuma-api add_monitor() kwargs
MONITORS = [
    {
        "type":          "http",
        "name":          "real-app",
        "url":           "http://real-app.kubeai-app.svc.cluster.local",
        "interval":      60,
        "retryInterval": 20,   # minimum enforced by Uptime Kuma API
        "maxretries":    3,
        "description":   "Flask app — kubeai-app namespace",
    },
    {
        "type":          "http",
        "name":          "n8n",
        "url":           "http://n8n.kubeai-automation.svc.cluster.local",
        "interval":      60,
        "retryInterval": 20,
        "maxretries":    3,
        "description":   "n8n automation platform — kubeai-automation namespace",
    },
    {
        "type":          "http",
        "name":          "Grafana",
        "url":           "http://kps-grafana.kubeai-monitoring.svc.cluster.local",
        "interval":      60,
        "retryInterval": 20,
        "maxretries":    3,
        "description":   "Grafana dashboard — kubeai-monitoring namespace",
    },
    {
        "type":          "http",
        "name":          "Prometheus",
        "url":           "http://kps-kube-prometheus-stack-prometheus.kubeai-monitoring.svc.cluster.local:9090",
        "interval":      60,
        "retryInterval": 20,
        "maxretries":    3,
        "description":   "Prometheus — kubeai-monitoring namespace",
    },
    {
        "type":          "http",
        "name":          "AI Bridge",
        "url":           "http://ai-bridge.kubeai-ai.svc.cluster.local:8088/healthz",
        "interval":      60,
        "retryInterval": 20,
        "maxretries":    3,
        "description":   "FastAPI AI bridge — kubeai-ai namespace",
    },
    {
        "type":          "http",
        "name":          "Uptime Kuma (self)",
        "url":           "http://uptime-kuma.kubeai-uptime.svc.cluster.local:3001",
        "interval":      60,
        "retryInterval": 20,
        "maxretries":    2,
        "description":   "Uptime Kuma self-check",
    },
    {
        "type":          "port",
        "name":          "PostgreSQL",
        "hostname":      "pg-postgresql.kubeai-data.svc.cluster.local",
        "port":          5432,
        "interval":      60,
        "retryInterval": 20,
        "maxretries":    3,
        "description":   "Bitnami PostgreSQL — kubeai-data namespace",
    },
    {
        "type":          "http",
        "name":          "Alertmanager",
        "url":           "http://kps-kube-prometheus-stack-alertmanager.kubeai-monitoring.svc.cluster.local:9093",
        "interval":      120,
        "retryInterval": 20,
        "maxretries":    3,
        "description":   "Alertmanager — kubeai-monitoring namespace",
    },
]

# ── CLI args ──────────────────────────────────────────────────────────────────
def parse_args():
    p = argparse.ArgumentParser(description="Provision KubeAI Lab monitors in Uptime Kuma")
    p.add_argument("--url",      default="http://localhost:3001", help="Uptime Kuma URL")
    p.add_argument("--user",     default="",   help="Admin username")
    p.add_argument("--password", default="",   help="Admin password (prompted if omitted)")
    p.add_argument("--dry-run",  action="store_true", help="Print monitors without creating them")
    return p.parse_args()

# ── Helpers ───────────────────────────────────────────────────────────────────
GREEN  = "\033[0;32m"
CYAN   = "\033[0;36m"
YELLOW = "\033[1;33m"
RED    = "\033[0;31m"
RESET  = "\033[0m"
BOLD   = "\033[1m"

def ok(msg):   print(f"{GREEN}  ✓  {RESET}{msg}")
def info(msg): print(f"{CYAN}  ►  {RESET}{msg}")
def warn(msg): print(f"{YELLOW}  ⚠  {RESET}{msg}")
def fail(msg): print(f"{RED}  ✗  {RESET}{msg}", file=sys.stderr)

# ── Main ──────────────────────────────────────────────────────────────────────
def main():
    args = parse_args()

    # Import check
    try:
        from uptime_kuma_api import UptimeKumaApi, MonitorType
    except ImportError:
        fail("uptime-kuma-api not installed. Run:")
        print("    pip install uptime-kuma-api")
        sys.exit(1)

    # Map type strings → MonitorType enum
    TYPE_MAP = {
        "http": MonitorType.HTTP,
        "port": MonitorType.PORT,
        "ping": MonitorType.PING,
        "dns":  MonitorType.DNS,
    }

    # Dry-run mode
    if args.dry_run:
        print(f"\n{BOLD}  Monitors that would be created:{RESET}\n")
        for m in MONITORS:
            t = m["type"]
            target = m.get("url") or f"{m.get('hostname')}:{m.get('port')}"
            print(f"  {CYAN}[{t.upper():4}]{RESET}  {m['name']:20}  {target}")
        print()
        return

    # Credentials
    username = args.user or input("  Uptime Kuma username: ")
    password = args.password or getpass.getpass("  Uptime Kuma password: ")

    print(f"\n{BOLD}{CYAN}  Connecting to {args.url}{RESET}")

    try:
        api = UptimeKumaApi(args.url)
        api.login(username, password)
        ok(f"Logged in as '{username}'")
    except Exception as e:
        fail(f"Login failed: {e}")
        sys.exit(1)

    # Fetch existing monitor names to avoid duplicates
    try:
        existing = {m["name"] for m in api.get_monitors()}
    except Exception:
        existing = set()

    print()
    created = 0
    skipped = 0
    errors  = 0

    for m in MONITORS:
        name = m["name"]
        if name in existing:
            warn(f"'{name}' already exists — skipping.")
            skipped += 1
            continue

        info(f"Creating monitor: {name}")
        monitor_type = TYPE_MAP.get(m["type"], MonitorType.HTTP)

        try:
            kwargs = {
                "type":          monitor_type,
                "name":          name,
                "interval":      m.get("interval", 60),
                "retryInterval": m.get("retryInterval", 20),
                "maxretries":    m.get("maxretries", 3),
                "description":   m.get("description", ""),
            }

            if m["type"] == "port":
                kwargs["hostname"] = m["hostname"]
                kwargs["port"]     = m["port"]
            else:
                kwargs["url"]    = m["url"]

            api.add_monitor(**kwargs)
            ok(f"  '{name}' created.")
            created += 1

        except Exception as e:
            fail(f"  Failed to create '{name}': {e}")
            errors += 1

    api.disconnect()

    print(f"\n{BOLD}  Summary:{RESET}")
    print(f"  Created : {GREEN}{created}{RESET}")
    print(f"  Skipped : {YELLOW}{skipped}{RESET} (already existed)")
    print(f"  Errors  : {RED}{errors}{RESET}")
    print()

    if errors == 0:
        ok(f"{BOLD}All monitors provisioned. Open http://localhost:3001{RESET}")
    else:
        warn("Some monitors failed — check output above.")


if __name__ == "__main__":
    main()
