# 05-ai

The AI bridge. FastAPI service that runs **in-cluster** with a scoped ServiceAccount and talks to your host-running LLM (Ollama or LM Studio).

## Layout

```
ollama-setup.md            external LLM setup
ai-bridge/
  server.py                FastAPI: /suggest /confirm /execute /healthz /metrics
  prompts.py               versioned system prompt + few-shot
  requirements.txt
  Dockerfile-repo-root     image build (contains kubectl + the guardrail module)
  run.sh                   LOCAL-only dev server (bypasses k8s)
k8s/
  rbac.yaml                ServiceAccount + cluster-read + scoped-mutate on kubeai-app
  deployment.yaml          Deployment + Service + Secret + ConfigMap
deploy.sh                  build image into Minikube + apply manifests
```

## Endpoints

| Method | Path       | Auth | Purpose |
|--------|------------|------|---------|
| POST   | /suggest   | X-KubeAI-Token | NL → guardrail-filtered kubectl preview |
| POST   | /confirm   | X-KubeAI-Token | strip dry-run, return executable + confirmation_token |
| POST   | /execute   | X-KubeAI-Token | run the command ONLY if the token matches a pending /confirm |
| GET    | /healthz   | — | liveness |
| GET    | /metrics   | — | Prometheus counters |

## Two-step -> three-step approval flow

Previous design had only suggest + confirm, with execution happening inside n8n's Execute Command node. That had two problems:

1. n8n's image has no kubectl binary.
2. Mixing execution into n8n blurred the trust boundary — the guardrail lives in the bridge, so having the bridge also run the command keeps the decision and the action colocated.

New flow:

1. n8n POSTs `/suggest` → gets preview command with `--dry-run=client`.
2. User approves in the UI.
3. n8n POSTs `/confirm` → bridge strips dry-run, re-runs guardrail, returns `executable_command` + short-lived `confirmation_token`.
4. n8n POSTs `/execute` with the exact `command` + `confirmation_token` → bridge runs kubectl.
5. Bridge returns `{exit_code, stdout, stderr, duration_ms}`.

The confirmation_token has a 2-minute TTL, is single-use, and is process-local. It prevents replay from anyone who scraped a `/suggest` response, and prevents a compromised n8n from executing anything that didn't go through a human-approval step first.

## Two LLM backends

Set `LLM_BACKEND` to `ollama` (default) or `lmstudio`. Both are OpenAI-chat-compatible in the ways the bridge needs.

```yaml
# Ollama
env:
  - {name: LLM_BACKEND, value: "ollama"}
  - {name: LLM_URL,     value: "http://host.minikube.internal:11434"}
  - {name: LLM_MODEL,   value: "llama3.1:8b"}

# LM Studio (e.g. Gemma)
env:
  - {name: LLM_BACKEND, value: "lmstudio"}
  - {name: LLM_URL,     value: "http://host.minikube.internal:1234"}
  - {name: LLM_MODEL,   value: "gemma-3-4b-it"}
```

`host.minikube.internal` on the Docker driver maps to the host. If it doesn't resolve, fallback is to add `hostAliases` in the Deployment with your actual host IP.

## Build + deploy

```bash
chmod +x deploy.sh
./deploy.sh
```

The script builds the image against Minikube's docker daemon (avoids a registry push) and applies RBAC + Deployment.

## Local dev

If you want the fast edit-loop (no container rebuild each change), the old `run.sh` still works. But nothing in the in-cluster deployment will see your changes until you rebuild.

```bash
cd ai-bridge
GUARDRAILS_PATH="$(cd ../../07-guardrails && pwd)" \
  KUBEAI_BRIDGE_TOKEN="dev" \
  LLM_URL="http://localhost:11434" \
  ./run.sh
```

## What the bridge still does NOT do

- No conversation memory. Stateless.
- No cluster creation/deletion. Never.
- No cross-cluster support. One kubeconfig, which in-cluster is `/var/run/secrets/kubernetes.io/serviceaccount`.
- No secrets in request bodies. Tokens in headers only.
