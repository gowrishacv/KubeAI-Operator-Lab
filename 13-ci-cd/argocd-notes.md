# ArgoCD (GitOps)

The CI pipeline above does the "build + test + push" half. ArgoCD does the "deploy" half by watching git and reconciling the cluster.

## Why GitOps for this lab

Four things you can say in an interview that earn nods:

1. **Single source of truth.** The cluster state is whatever's in the repo at HEAD. No drift between "what I kubectl-applied" and "what's actually running".
2. **Rollback is a git revert.** Nothing fancy.
3. **Audit trail for free.** Who merged what, when. PR review doubles as deploy review.
4. **RBAC on the human side, not the cluster side.** Devs don't need cluster credentials to deploy.

## Minimal install

```bash
kubectl create namespace argocd
kubectl apply -n argocd -f https://raw.githubusercontent.com/argoproj/argo-cd/v2.12.3/manifests/install.yaml
kubectl -n argocd rollout status deploy/argocd-server --timeout=180s

# Admin password:
kubectl -n argocd get secret argocd-initial-admin-secret -o jsonpath='{.data.password}' | base64 -d

kubectl -n argocd port-forward svc/argocd-server 8080:443
# Open https://localhost:8080, user: admin
```

## Wire this repo as an App

```yaml
apiVersion: argoproj.io/v1alpha1
kind: Application
metadata:
  name: kubeai
  namespace: argocd
spec:
  project: default
  source:
    repoURL: https://github.com/<you>/k8s-ai-lab
    targetRevision: main
    path: 02-app/k8s
  destination:
    server: https://kubernetes.default.svc
    namespace: kubeai-app
  syncPolicy:
    automated:
      prune: true
      selfHeal: true
    syncOptions:
      - CreateNamespace=true
```

One App per folder (`02-app/k8s`, `03-monitoring`, etc) is often cleaner than one giant App — gives you per-component sync history.

## Common pitfalls

- **Helm-rendered apps.** Argo sees the chart source, not the rendered output. Use Kustomize overlays or `helm template` + argo-cd-apps pattern for heavier customization.
- **Secrets.** Argo will sync a `Secret` manifest if it's in git. Don't. Use SealedSecrets (encrypted in git, decrypted in cluster) or ExternalSecrets (referenced from a secret store).
- **Image tag bumps.** Argo doesn't "see" new image tags unless git changes. Use Argo Image Updater or a CI step that opens a PR bumping the tag.

## Alternatives

**Flux** is the main competitor. Similar feature set. Flux's source-controller is more explicit; Argo's UI is more polished. Either works. Pick one and stick.
