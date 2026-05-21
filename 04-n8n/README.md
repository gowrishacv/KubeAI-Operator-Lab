# 04-n8n

n8n as the user-facing layer. User types natural language in a chat/form node, n8n calls the AI bridge, the bridge calls Ollama, guardrails filter, n8n runs the approved kubectl via an Execute Command node.

## Deploy

```bash
chmod +x deploy.sh
./deploy.sh
```

## First login

1. Add `<minikube-ip> n8n.kubeai.local` to `/etc/hosts`.
2. Open http://n8n.kubeai.local.
3. Log in with the basic auth creds from `n8n.yaml`. Change them.

## Backend: PostgreSQL (not SQLite)

Since 09-database runs a shared Postgres, n8n is configured with `DB_TYPE=postgresdb` out of the gate. Connection details live in the `db-n8n` Secret created by `09-database/secrets.yaml` and are injected via `envFrom`.

With Postgres in place, n8n can scale horizontally (queue execution mode). The current manifest still uses `strategy: Recreate` + 1 replica because the workflow editor needs session-stickiness we haven't wired up; for execution scale-out, switch to `EXECUTIONS_MODE=queue` with a Redis/BullMQ queue and multiple workers. That's the right next step once the happy path is working.

The PVC still exists because n8n uses `/home/node/.n8n` for the encryption key file at first boot. With the encryption key provided via env, the PVC is largely vestigial — you could remove it, but leaving it avoids surprises if the env var is missing on a restart.

## Auth

Basic auth is enabled. That's the floor, not the ceiling. The encryption key in the secret is dev-only. For anything beyond the laptop:

- Move secrets out of the manifest into SealedSecrets, ExternalSecrets, or Azure Key Vault.
- Put an auth proxy in front (oauth2-proxy, Cloudflare Access, AAD App Proxy).
- Never expose n8n with webhook URLs publicly without auth on the webhooks.

## Why n8n and not a custom UI

Speed. Visual debugging of the full pipeline (user → AI → guardrail → kubectl → result) is the point. Each node shows its inputs and outputs, which makes the whole thing tangible during demos. You can always replace it later with a thin frontend that calls the AI bridge directly.
