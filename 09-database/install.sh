#!/usr/bin/env bash
# 09-database/install.sh
# Shared Postgres for n8n metadata + real-app data.
# One instance, two logical databases. Realistic for a small platform lab.
set -euo pipefail

NS="kubeai-data"
RELEASE="pg"
HERE="$(cd "$(dirname "$0")" && pwd)"

kubectl create ns "${NS}" --dry-run=client -o yaml | kubectl apply -f -
kubectl label ns "${NS}" app.kubernetes.io/part-of=kubeai kubeai.zone=data --overwrite

echo "==> Applying app-level secrets before the chart so they exist at startup"
kubectl apply -f "${HERE}/secrets.yaml"

echo "==> Adding Bitnami repo"
helm repo add bitnami https://charts.bitnami.com/bitnami >/dev/null
helm repo update >/dev/null

echo "==> Installing Bitnami Postgres"
helm upgrade --install "${RELEASE}" bitnami/postgresql \
  --namespace "${NS}" \
  --values "${HERE}/values.yaml" \
  --wait --timeout 8m

echo "==> Creating app + n8n databases"
kubectl -n "${NS}" exec -i ${RELEASE}-postgresql-0 -- bash -c '
  PGPASSWORD="$POSTGRES_POSTGRES_PASSWORD" psql -U postgres <<SQL
  CREATE DATABASE n8n OWNER n8n_user;
  CREATE DATABASE realapp OWNER app_user;
  GRANT ALL PRIVILEGES ON DATABASE n8n TO n8n_user;
  GRANT ALL PRIVILEGES ON DATABASE realapp TO app_user;
SQL
' || echo "(databases probably already exist, continuing)"

echo "==> Done. Postgres available at pg-postgresql.${NS}.svc:5432"
