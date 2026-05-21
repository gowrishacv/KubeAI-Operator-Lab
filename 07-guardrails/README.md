# 07-guardrails

The most important folder in this repo. Every command the AI suggests passes through `Guardrail.check()`. Default deny.

## What it does

Given a string like `kubectl scale deploy/real-app --replicas=3 -n kubeai-app`, returns a `Decision`:

```python
Decision(
  allowed=False,
  verb="scale",
  namespace="kubeai-app",
  resource="deploy/real-app",
  normalized_argv=[...],
  reasons=["verb 'scale' is mutating. Add --dry-run=client first..."]
)
```

## Layers of checking

1. **Parse.** Must be a valid `kubectl ...` shell command. Anything else is out.
2. **Verb.** Allowlist + denylist. Denylist wins ties.
3. **Namespace.** Required by default. Protected namespaces (`kube-system`, `default`, etc.) are never allowed.
4. **Resource.** Optional allowlist. Unknown resource types are rejected when the allowlist is set.
5. **Flag patterns.** Regex denylist. Catches `--all-namespaces`, `--force`, `--context=`, `--as=`, etc.
6. **Mutation gate.** Any mutating verb (`apply`, `scale`, `patch`, ...) must carry `--dry-run=client` on the first pass. Execution comes only after the user confirms in n8n.

## Run tests

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
pytest -q
```

## Design choices worth knowing

- **Pure function. No network, no LLM.** Tests are fast and deterministic.
- **shlex for parsing.** Handles quotes and escapes. Not a full shell parser. `;`, `|`, `&&` will produce a single weird arg list, which fails every check. That's the point.
- **Denylist > allowlist.** If a verb is in both, it's denied.
- **The rule file is data, not code.** You can swap policy per environment without touching Python.

## Why the dry-run gate

Users asking for scale/patch in natural language is fine. Executing it on their behalf without showing them the resolved command is not. The assistant's job on the first pass is: "here's exactly what I'll run. Confirm?". Only on confirm does n8n strip `--dry-run=client` and run for real. This also means the AI bridge returns two fields: a safe preview command and a pending real command, and only the preview ever touches the cluster without explicit confirmation.
