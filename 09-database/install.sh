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
SUPERUSER_PASS=$(kubectl -n "${NS}" get secret pg-auth -o jsonpath="{.data.postgres-password}" | base64 --decode)
N8N_USER=$(kubectl -n "${NS}" get secret pg-auth -o jsonpath="{.data.n8n-user}" | base64 --decode)
N8N_PASS=$(kubectl -n "${NS}" get secret pg-auth -o jsonpath="{.data.n8n-password}" | base64 --decode)
APP_USER=$(kubectl -n "${NS}" get secret pg-auth -o jsonpath="{.data.app-user}" | base64 --decode)
APP_PASS=$(kubectl -n "${NS}" get secret pg-auth -o jsonpath="{.data.app-password}" | base64 --decode)

kubectl -n "${NS}" exec -i ${RELEASE}-postgresql-0 -- env PGPASSWORD="${SUPERUSER_PASS}" psql -U postgres <<SQL
  DO \$\$
  BEGIN
    IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = '${N8N_USER}') THEN
      CREATE ROLE ${N8N_USER} WITH LOGIN PASSWORD '${N8N_PASS}';
    END IF;
    IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = '${APP_USER}') THEN
      CREATE ROLE ${APP_USER} WITH LOGIN PASSWORD '${APP_PASS}';
    END IF;
  END
  \$\$;

  SELECT 'CREATE DATABASE n8n OWNER ${N8N_USER}' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'n8n')\gexec
  SELECT 'CREATE DATABASE realapp OWNER ${APP_USER}' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'realapp')\gexec
  GRANT ALL PRIVILEGES ON DATABASE n8n TO ${N8N_USER};
  GRANT ALL PRIVILEGES ON DATABASE realapp TO ${APP_USER};
SQL

echo "==> Done. Postgres available at pg-postgresql.${NS}.svc:5432"
