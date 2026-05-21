# 10-loadbalancer

MetalLB turns Minikube into something that behaves like a cloud cluster. Services of type `LoadBalancer` get real-looking `EXTERNAL-IP`s instead of `<pending>`.

## Install

```bash
chmod +x install.sh
./install.sh
```

Then disable the Minikube built-in ingress addon and reinstall nginx-ingress via Helm with `type=LoadBalancer`:

```bash
minikube -p kubeai addons disable ingress
helm repo add ingress-nginx https://kubernetes.github.io/ingress-nginx
helm upgrade --install ingress-nginx ingress-nginx/ingress-nginx \
  --namespace ingress-nginx --create-namespace \
  -f ingress-nginx-lb.yaml
```

Verify:

```bash
kubectl -n ingress-nginx get svc ingress-nginx-controller
# EXTERNAL-IP should be 192.168.49.XXX (in the MetalLB pool)
```

## Why this matters for interviews

AKS / EKS / GKE give you real load balancers. If you learn ops against Minikube's NodePort you miss the actual failure modes that matter in production: L4 vs L7, source IP preservation, idle connection timeouts, health check behavior, cost of cross-AZ LB traffic, etc.

MetalLB locally exposes you to the same vocabulary:
- L2 vs BGP mode (we use L2; BGP is closer to cloud-native behavior)
- Address pools (mirrors an Azure Standard SKU LB's IP reservation)
- Speaker failover on node loss
- ARP behavior for "free" IP announcement

## L2 vs BGP. Why L2 for the lab

L2 is simpler: one node answers ARP for the VIP. Good enough for a single-node Minikube, and for a small on-prem cluster with a flat L2 segment.

BGP is what you'd actually run in a serious on-prem setup. MetalLB peers with your top-of-rack switches, advertises /32 routes, and traffic is ECMP-distributed. That's also the model cloud LBs use under the hood (minus the peering).

## Interview talking points

**Where does this break?**
Single-node Minikube: speaker lives on the only node. Node dies, LB IP dies with it. Multi-node (KIND, k3s) is better if you want to see failover.

**What about source IP preservation?**
Set `Service.spec.externalTrafficPolicy: Local`. L4 traffic keeps client IP but only routes to nodes that have pods. Default is `Cluster`, which NATs source IPs.

**TLS termination?**
Either at the LB (ingress-nginx with cert-manager) or at a sidecar. Terminating at ingress is standard; TLS-passthrough at the LB to handle mTLS at the app is a valid variation you'd see with service meshes.

**Cloud equivalent?**
AKS: Azure Standard Load Balancer + AGIC or nginx-ingress. EKS: NLB or ALB. GKE: Google Cloud Load Balancer. Same semantics, different billing.
