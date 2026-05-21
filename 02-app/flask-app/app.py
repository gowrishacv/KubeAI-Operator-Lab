"""
real-app: a tiny Flask service used as a target workload for KubeAI.

Exposes:
  GET /          → greeting
  GET /healthz   → liveness
  GET /work      → simulates CPU work so Prometheus has something to chart
  GET /boom      → 500 on purpose (useful for 'why is my pod failing' demos)
"""
from __future__ import annotations

import os
import random
import time

from flask import Flask, jsonify
from prometheus_flask_exporter import PrometheusMetrics

app = Flask(__name__)

# Prometheus metrics
metrics = PrometheusMetrics(app)

VERSION = os.environ.get("APP_VERSION", "0.1.0")
FAIL_RATE = float(os.environ.get("FAIL_RATE", "0.0"))


@app.route("/")
def index():
    return jsonify(service="real-app", version=VERSION, ok=True)


@app.route("/healthz")
def healthz():
    if random.random() < FAIL_RATE:
        return jsonify(ok=False), 503
    return jsonify(ok=True)


@app.route("/work")
def work():
    start = time.time()
    x = 0
    for i in range(200_000):
        x += (i * i) % 7
    duration = (time.time() - start) * 1000
    return jsonify(ms=round(duration, 2), result=x)


@app.route("/boom")
def boom():
    raise RuntimeError("intentional failure for demos")


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", "8080")))