# 09-database

Shared PostgreSQL for the whole lab. One instance, two logical databases: `n8n` (workflow metadata) and `realapp` (application state). Separate DB users with passwords per consumer.

## Why one Postgres, not two

For a lab, sharing infrastructure is realistic: most startups run one managed Postgres with several logical databases before they ever need dedicated instances. For interview purposes, being able to say *"I'd split them when <noisy-neighbor / regulatory boundary / scale threshold> triggers"* is more interesting than pre-splitting.

## Install

```bash
chmod +x install.sh
./install.sh
```

## What you get

- Namespace: `kubeai-data`
- Service: `pg-postgresql.kubeai-data.svc.cluster.local:5432`
- Databases: `n8n`, `realapp`
- Users: `n8n_user`, `app_user` (plus `postgres` superuser, locked down via NetworkPolicy)
- `ServiceMonitor` so kube-prometheus-stack scrapes postgres-exporter automatically.

## Secrets wiring

`secrets.yaml` creates three secrets in three namespaces:
- `pg-auth` in `kubeai-data` (consumed by the chart itself)
- `db-n8n` in `kubeai-automation` (wired into n8n Deployment envFrom)
- `db-realapp` in `kubeai-app` (wired into real-app envFrom)

This pattern (each consumer namespace has its own secret with only what it needs) is the right shape for production. In a real setup, these come from SealedSecrets, External Secrets Operator pointing at Azure Key Vault, or your secret store of choice.

## Interview talking points

**Why not sqlite for n8n?**
Single-writer, no multi-replica story, corruption risk on PVC I/O hiccups. Postgres is the floor for anything beyond one-user-one-laptop.

**How would you do HA?**
For a lab: good enough. For prod: CloudNativePG or the Zalando Postgres Operator gives you streaming replication, point-in-time recovery, and automated failover. Cloud-managed (Azure Database for PostgreSQL Flexible Server) is the easier answer for small teams.

**Backups?**
CloudNativePG supports Barman backups to blob storage out of the box. Otherwise, a `CronJob` running `pg_basebackup` to a PVC, rotated to Azure Blob / S3. WAL archiving is table stakes — without it you have daily backups and a 24h RPO.

**Migrations?**
Alembic (Python/Flask side), Liquibase, or a CI step that runs migrations with a dedicated DB role (not the app's runtime role). Never let the runtime role have DDL.

**Connection pooling?**
pgbouncer as a sidecar or shared Service in front of the primary. Flask + SQLAlchemy without pooling will run out of connections fast.
