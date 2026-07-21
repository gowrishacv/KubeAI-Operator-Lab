"""
guardrails.py

The single chokepoint between an AI-suggested command and the cluster.
Policy is: default deny. A command is approved only if every check passes.

Design goals:
  1. Conservative. Err on the side of refusing.
  2. Deterministic. No LLM calls here. Pure Python.
  3. Traceable. Every decision comes with a reason.
  4. Replaceable. One class, one method, easy to test.

Usage:
    from guardrails import Guardrail, Decision

    g = Guardrail.from_rules_file("rules.yaml")
    result = g.check("kubectl scale deploy/real-app --replicas=3 -n kubeai-app")
    if result.allowed:
        run(result.normalized_argv)
    else:
        explain(result.reasons)
"""
from __future__ import annotations

import dataclasses
import re
import shlex
from pathlib import Path
from typing import Iterable

import yaml


@dataclasses.dataclass(frozen=True)
class Decision:
    allowed: bool
    verb: str | None
    namespace: str | None
    resource: str | None
    normalized_argv: list[str]
    reasons: list[str]

    def to_dict(self) -> dict:
        return dataclasses.asdict(self)


@dataclasses.dataclass
class Rules:
    allowed_verbs: set[str]
    denied_verbs: set[str]
    allowed_namespaces: set[str]
    protected_namespaces: set[str]
    allowed_resources: set[str]
    denied_flag_patterns: list[re.Pattern]
    require_namespace: bool
    require_dry_run_for_mutations: bool

    @classmethod
    def from_dict(cls, d: dict) -> "Rules":
        return cls(
            allowed_verbs=set(d.get("allowed_verbs", [])),
            denied_verbs=set(d.get("denied_verbs", [])),
            allowed_namespaces=set(d.get("allowed_namespaces", [])),
            protected_namespaces=set(d.get("protected_namespaces", [])),
            allowed_resources=set(d.get("allowed_resources", [])),
            denied_flag_patterns=[re.compile(p) for p in d.get("denied_flag_patterns", [])],
            require_namespace=bool(d.get("require_namespace", True)),
            require_dry_run_for_mutations=bool(d.get("require_dry_run_for_mutations", True)),
        )


MUTATING_VERBS = {
    "apply", "create", "delete", "edit", "patch", "replace",
    "scale", "rollout", "drain", "cordon", "uncordon", "taint",
    "label", "annotate", "exec", "cp", "port-forward", "debug",
}

# Short flags that consume the following token as their value.
# Long flags (--foo bar) are handled the same way. `--foo=bar` inlines the value.
VALUE_TAKING_FLAGS = {
    "-n", "--namespace",
    "-c", "--container",
    "-f", "--filename",
    "-l", "--selector",
    "-o", "--output",
    "--context", "--kubeconfig", "--as", "--as-group",
    "--server", "--token", "--user", "--cluster",
    "--tail", "--since", "--since-time",
    "--replicas", "--image",
    "--from", "--from-file", "--from-literal",
    "--type",
    "--timeout",
}


class Guardrail:
    def __init__(self, rules: Rules):
        self.rules = rules

    @classmethod
    def from_rules_file(cls, path: str | Path) -> "Guardrail":
        data = yaml.safe_load(Path(path).read_text())
        return cls(Rules.from_dict(data))

    def check(self, command: str) -> Decision:
        reasons: list[str] = []

        try:
            argv = shlex.split(command)
        except ValueError as e:
            return Decision(False, None, None, None, [], [f"could not parse command: {e}"])

        if not argv:
            return Decision(False, None, None, None, [], ["empty command"])

        if argv[0] not in ("kubectl", "prometheus-query"):
            return Decision(False, None, None, None, argv, ["only kubectl and prometheus-query are allowed"])

        verb = self._find_verb(argv)
        if verb is None:
            return Decision(False, None, None, None, argv, ["no kubectl verb found"])

        resource = self._find_resource(argv, verb)
        namespace = self._find_namespace(argv)

        # 1. Verb checks
        if verb in self.rules.denied_verbs:
            reasons.append(f"verb '{verb}' is explicitly denied")
        if self.rules.allowed_verbs and verb not in self.rules.allowed_verbs:
            reasons.append(f"verb '{verb}' is not in allowlist")

        # 2. Namespace checks
        if self.rules.require_namespace and not namespace and self._needs_namespace(argv, resource):
            reasons.append("namespace is required (-n / --namespace)")
        if namespace and namespace in self.rules.protected_namespaces:
            reasons.append(f"namespace '{namespace}' is protected")
        if (
            namespace
            and self.rules.allowed_namespaces
            and namespace not in self.rules.allowed_namespaces
        ):
            reasons.append(f"namespace '{namespace}' is not in allowlist")

        # 3. Resource checks (only when an allowlist is defined)
        if (
            resource
            and self.rules.allowed_resources
            and self._base_resource(resource) not in self.rules.allowed_resources
        ):
            reasons.append(f"resource '{resource}' is not in allowlist")

        # 4. Denied flag patterns (e.g. --all-namespaces, --force)
        joined = " ".join(argv)
        for pat in self.rules.denied_flag_patterns:
            if pat.search(joined):
                reasons.append(f"flag matches denied pattern '{pat.pattern}'")

        # 5. Mutating verb needs dry-run on first pass
        if (
            self.rules.require_dry_run_for_mutations
            and verb in MUTATING_VERBS
            and not self._has_dry_run(argv)
        ):
            reasons.append(
                f"verb '{verb}' is mutating. Add --dry-run=client first and confirm before execution."
            )

        allowed = not reasons
        return Decision(
            allowed=allowed,
            verb=verb,
            namespace=namespace,
            resource=resource,
            normalized_argv=argv,
            reasons=reasons,
        )

    # -- helpers ------------------------------------------------------------

    @staticmethod
    def _find_verb(argv: list[str]) -> str | None:
        if argv[0] == "prometheus-query":
            return "prometheus-query"
        # skip flags between 'kubectl' and the verb, e.g. kubectl --context X get ...
        i = 1
        while i < len(argv):
            tok = argv[i]
            if tok.startswith("-"):
                # Skip value-taking flags plus their value (unless value is inline with '=')
                if tok in VALUE_TAKING_FLAGS and "=" not in tok:
                    i += 2
                else:
                    i += 1
                continue
            return tok
        return None

    @staticmethod
    def _find_resource(argv: list[str], verb: str) -> str | None:
        if argv[0] == "prometheus-query":
            return None
        seen_verb = False
        i = 1
        while i < len(argv):
            tok = argv[i]
            if not seen_verb:
                if tok == verb:
                    seen_verb = True
                i += 1
                continue
            if tok.startswith("-"):
                if tok in VALUE_TAKING_FLAGS and "=" not in tok:
                    i += 2
                else:
                    i += 1
                continue
            return tok
        return None

    @staticmethod
    def _base_resource(resource: str) -> str:
        # "deploy/real-app" -> "deploy", "pods" -> "pods"
        return resource.split("/", 1)[0]

    @staticmethod
    def _find_namespace(argv: list[str]) -> str | None:
        for i, tok in enumerate(argv):
            if tok in ("-n", "--namespace") and i + 1 < len(argv):
                return argv[i + 1]
            if tok.startswith("--namespace="):
                return tok.split("=", 1)[1]
        return None

    @staticmethod
    def _needs_namespace(argv: list[str], resource: str | None = None) -> bool:
        if argv[0] == "prometheus-query":
            return False
        # cluster-scoped commands are exempt
        exempt_verbs = {"version", "cluster-info", "config", "api-resources", "api-versions"}
        for tok in argv[1:]:
            if not tok.startswith("-"):
                if tok in exempt_verbs:
                    return False
                break
        if resource:
            base_res = resource.split("/", 1)[0].lower()
            cluster_scoped = {"nodes", "node", "namespaces", "namespace", "ns", "persistentvolumes", "pv", "clusterroles", "clusterrolebindings"}
            if base_res in cluster_scoped:
                return False
        return True

    @staticmethod
    def _has_dry_run(argv: list[str]) -> bool:
        for tok in argv:
            if tok == "--dry-run=client" or tok == "--dry-run=server":
                return True
            if tok.startswith("--dry-run="):
                return True
        return False
