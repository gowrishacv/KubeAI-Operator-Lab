# Kubernetes Productivity Tools — Beyond kubectl

This guide introduces the additional Kubernetes productivity tools integrated into the **KubeAI Operator Lab**. These tools are based on the recommendations from Satyajit Das's article *[Kubernetes Tools Every Engineer Should Be Using — Beyond kubectl](https://medium.com/@satyajitdas0033/%EF%B8%8F-kubernetes-tools-every-engineer-should-be-using-beyond-kubectl-a772758aa3b8)*, which focuses on reducing terminal friction, accelerating debugging, and preventing human error.

---

## 1. k9s — Interactive Terminal UI

[k9s](https://github.com/derailed/k9s) is a terminal-based graphical dashboard that provides real-time cluster monitoring, resource navigation, and management. Instead of typing verbose `kubectl get/describe/logs` commands, `k9s` allows you to observe your cluster state interactively.

### How to use it in the Lab
1. Run `k9s` in your terminal:
   ```bash
   k9s
   ```
2. **Namespace Navigation**: Press `:` followed by `namespace` (or just `ns`), then select a namespace (e.g., `kubeai-app`, `kubeai-ai`, `kubeai-monitoring`).
3. **Resource Switching**: Press `:` followed by the resource name (e.g., `pod`, `svc`, `ingress`, `hpa`, `deploy`, `secret`) to view lists.
4. **Key Operations on Resources**:
   - `d`: Describe the selected resource.
   - `e`: Edit the YAML manifest of the resource.
   - `l`: View logs of the selected Pod/container.
   - `s`: Shell (`exec -it`) into the selected Pod.
   - `Ctrl+d`: Delete the selected resource (requires verification).
   - `Esc`: Go back to the previous screen.

> [!TIP]
> In `k9s`, you can view logs across all containers of a Pod simultaneously, or filter logs in real-time by typing `/` followed by your search term.

---

## 2. kubectx & kubens — Context & Namespace Managers

[kubectx & kubens](https://github.com/ahmetb/kubectx) are lightweight CLI utilities. `kubectx` switches your current cluster context, and `kubens` switches your default active namespace.

Since this lab uses multiple namespaces (`kubeai-app`, `kubeai-ai`, `kubeai-automation`, `kubeai-monitoring`, `kubeai-data`) for security boundaries and guardrail filtering, you will frequently switch between them.

### Interactive Mode (Enabled by `fzf`)
By installing the command-line fuzzy finder `fzf`, `kubectx` and `kubens` automatically run in an interactive fuzzy-search menu:

```bash
# Interactive namespace switcher
kubens

# Interactive context switcher
kubectx
```

Use your arrow keys or type search terms to select a namespace/context, then press `Enter` to switch. From then on, any standard `kubectl` command will target that namespace/context.

### Non-Interactive Switching

#### Namespace Switching (`kubens`)
```bash
# Switch default namespace to kubeai-ai
kubens kubeai-ai

# Switch default namespace to kubeai-app
kubens kubeai-app

# Switch back to the previous namespace
kubens -
```

#### Context Switching (`kubectx`)
```bash
# Switch context to the 'kubeai' Minikube profile
kubectx kubeai

# Switch back to the previous context (e.g. gke_project_region_cluster)
kubectx -

# Rename the current context to a friendly nickname
kubectx local-kubeai=.
```

---

## 3. stern — Multi-Pod Log Tailing

[stern](https://github.com/stern/stern) allows you to tail logs from multiple pods on Kubernetes, as well as multiple containers within those pods. Each result is color-coded for quick identification.

Unlike `kubectl logs`, which requires exact pod names and defaults to a single container, `stern` works with regular expressions for pod names, matching multiple replicas or related microservices automatically.

### Useful Commands for the Lab

- **Tail all logs in the current namespace**:
  ```bash
  stern .
  ```
- **Tail logs for the AI Bridge (even if it restarts or has multiple replicas)**:
  ```bash
  stern ai-bridge -n kubeai-ai
  ```
- **Tail logs for both the Flask app and the Nginx ingress controller**:
  ```bash
  stern "real-app|ingress-nginx" --all-namespaces
  ```
- **Tail logs since 15 minutes ago containing a specific error term**:
  ```bash
  stern real-app -n kubeai-app --since 15m --grep "Postgres"
  ```

---

## 4. popeye — Kubernetes Cluster Sanitizer

[popeye](https://popeyecli.io/) is a read-only CLI utility that scans your live Kubernetes cluster for potential misconfigurations, resource allocation issues, security violations, and general departures from best practices. It scores your cluster resources and provides a detailed report of warnings, errors, and recommendations.

Since this lab involves security policies (NetworkPolicies, Pod Security Standards), resource limits/quotas, and Prometheus monitoring, running `popeye` is an excellent way to audit your deployment quality.

### Useful Commands for the Lab

- **Scan the entire cluster**:
  ```bash
  popeye
  ```
- **Scan a specific namespace (e.g. `kubeai-app`)**:
  ```bash
  popeye -n kubeai-app
  ```
- **Save the audit report to a file**:
  ```bash
  popeye --save --output-file report.txt
  ```
- **Show only errors and warnings (hide OK resources)**:
  ```bash
  popeye -l error -l warn
  ```


---

## 5. krew — kubectl Plugin Manager

[krew](https://krew.sigs.k8s.io/) is the developer-friendly plugin manager for `kubectl`. It works like `apt`, `brew`, or `npm` but is dedicated to `kubectl` plugins. It enables you to quickly discover and install extensions that add command-line features.

### Usage
Once installed, you can search for and install community plugins:
```bash
# Update local plugin index
kubectl krew update

# Search for plugins
kubectl krew search

# Install a plugin (e.g., "neat" to clean up verbose YAML outputs, "tree" to see API relations)
kubectl krew install neat
kubectl krew install tree

# Run an installed plugin
kubectl neat -h
kubectl tree deployment real-app -n kubeai-app
```

> [!NOTE]
> Ensure that krew's binary directory is added to your shell path. Add the following to your `~/.zshrc` or `~/.bashrc`:
> `export PATH="${KREW_ROOT:-$HOME/.krew}/bin:$PATH"`

---

## 6. kubecolor — Colorized kubectl Output

[kubecolor](https://github.com/kubecolor/kubecolor) is a tool that colorizes your standard `kubectl` outputs. It wraps `kubectl` command outputs and automatically color-codes resources, keys, and values (such as pod statuses, ages, etc.) to make scanning output in a busy terminal much easier.

### Usage
Instead of `kubectl get pods`, simply run `kubecolor`:
```bash
kubecolor get pods -A
```

> [!TIP]
> You can alias `kubectl` to `kubecolor` in your terminal profile (`~/.zshrc` or `~/.bashrc`) so that all your normal `kubectl` commands are colorized automatically:
> `alias kubectl="kubecolor"`

---

## 7. kubescape — Kubernetes Security & Compliance Scanner

[kubescape](https://github.com/kubescape/kubescape) is an open-source security tool that scans your Kubernetes cluster, YAML manifests, and Helm charts. It helps detect security issues, compliance violations, and misconfigured RBAC permissions (such as checking against standard frameworks like NSA-CISA, MITRE ATT&CK, and OWASP).

### Usage
- **Scan the active cluster context**:
  ```bash
  kubescape scan
  ```
- **Scan specific manifests in the project**:
  ```bash
  kubescape scan 11-security/
  ```

---

## 8. pluto — Detect Deprecated APIs

[pluto](https://github.com/FairwindsOps/pluto) by Fairwinds is a utility that checks your Kubernetes manifests and Helm charts for deprecated or removed API versions (such as old versions of `Deployment` or `Ingress`). It's highly useful when preparing to upgrade your Kubernetes cluster version.

### Usage
- **Scan files in the repository**:
  ```bash
  pluto detect-files -d .
  ```
- **Scan Helm releases inside the cluster**:
  ```bash
  pluto detect-helm
  ```

---

## 9. Lens — Kubernetes GUI IDE

[Lens (OpenLens)](https://k8slens.dev/) is a popular, feature-rich desktop graphical user interface (GUI) designed for managing Kubernetes clusters. It provides full visual layouts for monitoring workloads, logs, events, resources, and custom resource definitions (CRDs) across multiple clusters.

Unlike the CLI tools in this guide, **Lens is a GUI application** and cannot be run in the terminal. If you prefer a visual dashboard, you can install the Lens application directly on your desktop.

---

## Summary of Installation

These tools are automatically checked and installed via Homebrew when you run the cluster bootstrap script:

```bash
cd 01-cluster
./start.sh
```

Or you can install them manually at any time:
```bash
# Install CLI productivity tools
brew install k9s kubectx stern fzf kubecolor kubescape krew
brew install derailed/popeye/popeye
brew install FairwindsOps/tap/pluto
```
