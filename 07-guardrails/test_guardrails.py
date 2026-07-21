"""Tests for the guardrail. Run: pytest -q"""
from __future__ import annotations

from pathlib import Path

import pytest

from guardrails import Guardrail


@pytest.fixture(scope="module")
def guard() -> Guardrail:
    rules_path = Path(__file__).parent / "rules.yaml"
    return Guardrail.from_rules_file(rules_path)


# -- allowed cases -----------------------------------------------------------

def test_plain_get_pods(guard):
    d = guard.check("kubectl get pods -n kubeai-app")
    assert d.allowed, d.reasons
    assert d.verb == "get"
    assert d.namespace == "kubeai-app"


def test_describe_deployment(guard):
    d = guard.check("kubectl describe deploy/real-app -n kubeai-app")
    assert d.allowed, d.reasons


def test_logs(guard):
    d = guard.check("kubectl logs -n kubeai-app deploy/real-app --tail=100")
    assert d.allowed, d.reasons


def test_scale_with_dry_run(guard):
    d = guard.check(
        "kubectl scale deploy/real-app --replicas=3 -n kubeai-app --dry-run=client"
    )
    assert d.allowed, d.reasons


# -- denied: protected namespaces -------------------------------------------

@pytest.mark.parametrize("ns", ["kube-system", "kube-public", "default", "ingress-nginx"])
def test_protected_namespaces_blocked(guard, ns):
    d = guard.check(f"kubectl get pods -n {ns}")
    assert not d.allowed
    assert any("protected" in r for r in d.reasons)


# -- denied: destructive verbs ----------------------------------------------

def test_delete_is_denied(guard):
    d = guard.check("kubectl delete deploy/real-app -n kubeai-app")
    assert not d.allowed
    assert any("delete" in r for r in d.reasons)


def test_drain_is_denied(guard):
    d = guard.check("kubectl drain minikube")
    assert not d.allowed


def test_exec_is_denied(guard):
    d = guard.check("kubectl exec -it mypod -n kubeai-app -- /bin/sh")
    assert not d.allowed


# -- denied: dangerous flags ------------------------------------------------

def test_all_namespaces_denied(guard):
    d = guard.check("kubectl get pods --all-namespaces")
    assert not d.allowed
    assert any("all-namespaces" in r or "namespace" in r for r in d.reasons)


def test_dash_A_denied(guard):
    d = guard.check("kubectl get pods -A")
    assert not d.allowed


def test_context_swap_denied(guard):
    d = guard.check("kubectl --context=prod get pods -n kubeai-app")
    assert not d.allowed


def test_as_impersonate_denied(guard):
    d = guard.check("kubectl get pods -n kubeai-app --as=system:admin")
    assert not d.allowed


# -- denied: mutations without dry-run --------------------------------------

def test_scale_without_dry_run_blocked(guard):
    d = guard.check("kubectl scale deploy/real-app --replicas=3 -n kubeai-app")
    assert not d.allowed
    assert any("dry-run" in r for r in d.reasons)


def test_apply_without_dry_run_blocked(guard):
    d = guard.check("kubectl apply -f foo.yaml -n kubeai-app")
    assert not d.allowed


# -- denied: non-kubectl ----------------------------------------------------

def test_non_kubectl_rejected(guard):
    d = guard.check("rm -rf /")
    assert not d.allowed
    assert any("kubectl" in r for r in d.reasons)


def test_shell_injection_rejected(guard):
    d = guard.check("kubectl get pods -n kubeai-app; rm -rf /")
    # shlex parses as a single arg list; the ';' becomes a literal token,
    # which fails verb/resource validation. Either outcome is fine as long as denied.
    assert not d.allowed


# -- missing namespace -------------------------------------------------------

def test_missing_namespace_blocked(guard):
    d = guard.check("kubectl get pods")
    assert not d.allowed
    assert any("namespace" in r for r in d.reasons)


def test_cluster_info_allowed_without_namespace(guard):
    # exempt from namespace requirement, but 'cluster-info' not in allowed_verbs so still denied.
    # That's expected: we default-deny unknown verbs.
    d = guard.check("kubectl cluster-info")
    assert not d.allowed


def test_prometheus_query_allowed(guard):
    d = guard.check('prometheus-query "up"')
    assert d.allowed, d.reasons
    assert d.verb == "prometheus-query"
    assert d.namespace is None


def test_get_nodes_allowed_without_namespace(guard):
    d = guard.check("kubectl get nodes")
    assert d.allowed, d.reasons
    assert d.verb == "get"
    assert d.resource == "nodes"
