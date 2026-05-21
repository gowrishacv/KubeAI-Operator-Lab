# 06-automation

The n8n workflow that stitches user input to the AI bridge. Pure HTTP — no kubectl binary inside n8n, no ServiceAccount gymnastics here. Execution lives in the bridge (see 05-ai).

## Files

- `workflows/nl-to-kubectl.json` — 3-step workflow: /suggest → /confirm → /execute

## Import the workflow

1. Open n8n (see `04-n8n/README.md`).
2. Top right → **Import from File** → `workflows/nl-to-kubectl.json`.
3. In n8n **Settings** → **Variables**, create `KUBEAI_BRIDGE_TOKEN` matching the token in `05-ai/k8s/deployment.yaml` (Secret `ai-bridge-secrets`) and in `04-n8n/n8n.yaml` (Secret `n8n-auth`). All three must match.
4. Save. Activate.

## Webhooks

| URL | Body |
|---|---|
| `POST /webhook/kubeai`         | `{"input": "natural language request"}` |
| `POST /webhook/kubeai/approve` | `{"command": "kubectl ... --dry-run=client"}` |

The user or a thin UI calls `/kubeai` first, shows the returned `preview_command` + `explanation`, waits for a human click, then calls `/kubeai/approve` with the exact command string from the preview.

## Flow

```
 user ──► /webhook/kubeai ──► Bridge /suggest
                                    │
                                    ├─ allowed:true  ─► return preview
                                    └─ allowed:false ─► return reasons
                               
 user approves in UI
 
 UI ──► /webhook/kubeai/approve ──► Bridge /confirm
                                        │
                                        ├─ allowed:true ─► Bridge /execute ──► return stdout/stderr
                                        └─ allowed:false ─► return reasons
```

## Why drop ExecuteCommand

Three reasons:

1. The `n8nio/n8n` image has no kubectl binary. Adding it means maintaining a custom image.
2. Running kubectl from n8n meant n8n needed a ServiceAccount and RBAC. Duplicating the bridge's RBAC is wasted work.
3. The guardrail and the execution belonged on the same side of the trust boundary. Now they are.

The old `rbac-for-n8n.yaml` is no longer needed. The bridge's RBAC in `05-ai/k8s/rbac.yaml` is the only source of cluster privileges.

## Interview talking points

**"What stops n8n from calling /execute directly without going through /confirm?"**
`/execute` requires a `confirmation_token` that only `/confirm` hands out, is valid for 2 minutes, and is single-use. A misconfigured or compromised n8n still can't execute arbitrary commands.

**"What if the bridge pod restarts between /confirm and /execute?"**
The token is process-local, so it's gone. That's a feature. The alternative — persisting tokens in Redis — adds a new blast-radius target. For a lab, the "approval window expires when the pod recycles" trade-off is correct.

**"Why not JWT for the bridge token?"**
Shared secret is fine for two internal services. JWTs shine when you need claims, expiry, and multi-issuer trust — none of which applies here. Over-engineer when the need appears, not before.
