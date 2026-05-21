# 13-ci-cd

Two halves: CI (build + test) and CD (deploy). This folder shows both.

## Files

- `.github/workflows/ci.yaml` — GitHub Actions pipeline: guardrail tests, kubeconform lint, Trivy scan, image build + push to GHCR
- `argocd-notes.md` — GitOps deployment with ArgoCD

## Why both halves are scripted

A common interview trap: "walk me through what happens between a developer commit and production". If the answer is `I run helm upgrade`, that's 2020. The answer you want:

1. PR opens. CI runs: lint, unit tests, image build on a cache, security scan.
2. PR merges to main. CI pushes image with a versioned tag (`sha-abcd1234`).
3. An Argo Image Updater sees the new tag, bumps a Kustomize overlay via PR.
4. Second PR merges. Argo syncs. Cluster converges. Done.

Between step 1 and step 4 a human saw diffs twice. No one typed `kubectl` against production.

## What the CI pipeline catches

| Step | Catches |
|---|---|
| `pytest` on guardrails | regression in command-filtering logic |
| `kubeconform` on YAML | typos, wrong API versions, malformed specs |
| `trivy fs` | high/critical CVEs in pinned deps |
| Image build | dockerfile syntax, broken base image |
| GHCR push | reproducible tag tied to commit SHA |

## What's missing (and worth mentioning in interviews)

- **E2E tests.** A kind/minikube-in-CI job that stands up the lab and hits the webhook. Costs CI minutes but catches wiring bugs.
- **Policy-as-code.** `conftest` or `kyverno-cli` running Rego/Kyverno policies against manifests.
- **SBOM + signing.** `syft` for the SBOM, `cosign` to sign the image. Downstream (Argo) verifies with a cosign webhook.
- **Chart testing.** `helm lint` + `ct install` for any charts you ship.

## Running locally

You can run the same commands the pipeline runs:

```bash
# Guardrails
cd 07-guardrails && pytest -q

# YAML lint (install kubeconform first)
kubeconform -summary -ignore-missing-schemas **/*.yaml

# Trivy
trivy fs --severity HIGH,CRITICAL .
```

## Interview talking points

**"Pipeline gets slow. What do you cut?"**
Not security scans. Cache dependencies (pip cache, buildx layer cache). Run lints in parallel with tests. Only rebuild images when `02-app/flask-app/**` changes — paths filter.

**"How do you test a prompt change?"**
Keep an eval dataset (`07-guardrails/eval/*.yaml` — not shipped yet) with ~50 NL inputs and expected verb/namespace/allowed. CI runs the prompt against a local small model on every PR. Non-deterministic, so require 95% pass with variance < 2%. Bigger models in a nightly job.

**"How do you deploy a prompt rollback?"**
Prompts are in `05-ai/ai-bridge/prompts.py` with a `PROMPT_VERSION` string. Git revert → CI → new image → Argo sync. Same as code.
