"""
server.py — KubeAI AI Bridge

FastAPI service that runs in-cluster. Takes natural language, asks a local LLM
(Ollama or LM Studio), runs the guardrail, and — only on explicit confirmation —
executes the approved kubectl command using the pod's ServiceAccount token.

Endpoints:
  POST /suggest   body: {"input": "..."}  (requires X-KubeAI-Token header)
    -> {allowed, command, reasons, explanation, confidence, prompt_version}

  POST /confirm   body: {"command": "kubectl ... --dry-run=client"}
    -> re-runs guardrail after stripping --dry-run, returns executable_command

  POST /execute   body: {"command": "kubectl ...", "confirmation_token": "..."}
    -> actually runs it. Returns stdout, stderr, exit_code.
       The confirmation_token must have been produced by /confirm in the same
       process (prevents replay from an attacker who scraped a /suggest output).

  GET /healthz
  GET /metrics   (prometheus)

Environment:
  LLM_BACKEND         "ollama" (default) or "lmstudio"
  LLM_URL             default per-backend (ollama:11434, lmstudio:1234)
  LLM_MODEL           default llama3.1:8b (ollama) or local-model (lmstudio)
  KUBEAI_BRIDGE_TOKEN shared secret, required in X-KubeAI-Token
  RULES_FILE          default /etc/kubeai/rules.yaml (mounted from ConfigMap)
"""
from __future__ import annotations

import asyncio
import hmac
import json
import os
import secrets
import shlex
import sys
import time
import logging
from pathlib import Path

import httpx
from fastapi import FastAPI, Header, HTTPException, Response
from fastapi.responses import HTMLResponse, FileResponse
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

# --- structured JSON logging -----------------------------------------------
class JsonFormatter(logging.Formatter):
    def format(self, record):
        log_record = {
            "timestamp": self.formatTime(record, "%Y-%m-%dT%H:%M:%SZ"),
            "level": record.levelname,
            "message": record.getMessage(),
            "module": record.module,
        }
        if hasattr(record, "correlation_id"):
            log_record["correlation_id"] = record.correlation_id
        return json.dumps(log_record)

logger = logging.getLogger("kubeai-bridge")
logger.setLevel(logging.INFO)
handler = logging.StreamHandler(sys.stdout)
handler.setFormatter(JsonFormatter())
logger.addHandler(handler)

# --- import local modules (guardrails + prompts) ---------------------------
GUARDRAILS_PATH = Path(os.environ.get("GUARDRAILS_PATH", "/opt/kubeai/guardrails")).resolve()
if not GUARDRAILS_PATH.exists():
    GUARDRAILS_PATH = (Path(__file__).resolve().parents[2] / "07-guardrails").resolve()
sys.path.insert(0, str(GUARDRAILS_PATH))

from guardrails import Guardrail  # noqa: E402
from prompts import build_messages, PROMPT_VERSION  # noqa: E402

# --- config ----------------------------------------------------------------
RULES_FILE = os.environ.get("RULES_FILE", str(GUARDRAILS_PATH / "rules.yaml"))
AUTH_TOKEN = os.environ.get("KUBEAI_BRIDGE_TOKEN", "")
LLM_BACKEND = os.environ.get("LLM_BACKEND", "ollama").lower()

if LLM_BACKEND == "lmstudio":
    DEFAULT_URL = "http://host.minikube.internal:1234"
    DEFAULT_MODEL = os.environ.get("LLM_MODEL", "local-model")
else:  # ollama
    DEFAULT_URL = "http://host.minikube.internal:11434"
    DEFAULT_MODEL = os.environ.get("LLM_MODEL", "llama3.1:8b")

LLM_URL = os.environ.get("LLM_URL", DEFAULT_URL)
LLM_MODEL = DEFAULT_MODEL

# --- app -------------------------------------------------------------------
app = FastAPI(title="KubeAI Bridge", version="0.2.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
guardrail = Guardrail.from_rules_file(RULES_FILE)

# Short-lived confirmation tokens. Keyed by token, value is (command, expires_at).
# For real HA use a shared store (Redis). For the lab, process memory is fine
# and limits the blast radius of a leak to that pod.
_confirm_tokens: dict[str, tuple[str, float]] = {}
CONFIRM_TTL_SECONDS = 120

# --- metrics (minimal, no dependency on prom client) -----------------------
_metrics = {
    "suggest_total": 0,
    "suggest_allowed": 0,
    "suggest_denied": 0,
    "confirm_total": 0,
    "execute_total": 0,
    "execute_success": 0,
    "execute_error": 0,
    "llm_errors": 0,
}


# --- models ----------------------------------------------------------------
class SuggestIn(BaseModel):
    input: str = Field(..., min_length=1, max_length=2000)


class SuggestOut(BaseModel):
    allowed: bool
    command: str
    reasons: list[str]
    explanation: str
    confidence: float
    prompt_version: str


class ConfirmIn(BaseModel):
    command: str


class ConfirmOut(BaseModel):
    allowed: bool
    executable_command: str
    reasons: list[str]
    confirmation_token: str


class ExecuteIn(BaseModel):
    command: str
    confirmation_token: str


class ExecuteOut(BaseModel):
    exit_code: int
    stdout: str
    stderr: str
    duration_ms: int
    ran: str


# --- auth ------------------------------------------------------------------
def _check_auth(token_header: str | None) -> None:
    if not AUTH_TOKEN:
        # Misconfiguration. Fail closed.
        raise HTTPException(status_code=500, detail="bridge has no KUBEAI_BRIDGE_TOKEN set")
    if not token_header or not hmac.compare_digest(token_header, AUTH_TOKEN):
        raise HTTPException(status_code=401, detail="bad or missing X-KubeAI-Token")


# --- endpoints -------------------------------------------------------------
@app.get("/healthz")
async def healthz():
    return {
        "ok": True,
        "backend": LLM_BACKEND,
        "model": LLM_MODEL,
        "llm_url": LLM_URL,
        "prompt_version": PROMPT_VERSION,
    }


@app.get("/metrics/json")
async def metrics_json():
    return _metrics


@app.get("/rules/json")
async def rules_json():
    return _rules_to_dict(guardrail.rules)


def _rules_to_dict(rules) -> dict:
    return {
        "allowed_verbs": sorted(list(rules.allowed_verbs)),
        "denied_verbs": sorted(list(rules.denied_verbs)),
        "allowed_namespaces": sorted(list(rules.allowed_namespaces)),
        "protected_namespaces": sorted(list(rules.protected_namespaces)),
        "allowed_resources": sorted(list(rules.allowed_resources)),
        "denied_flag_patterns": [p.pattern if hasattr(p, "pattern") else str(p) for p in rules.denied_flag_patterns],
        "require_namespace": rules.require_namespace,
        "require_dry_run_for_mutations": rules.require_dry_run_for_mutations,
    }


class RulesUpdateIn(BaseModel):
    allowed_verbs: list[str] | None = None
    denied_verbs: list[str] | None = None
    allowed_namespaces: list[str] | None = None
    protected_namespaces: list[str] | None = None
    allowed_resources: list[str] | None = None
    denied_flag_patterns: list[str] | None = None
    require_namespace: bool | None = None
    require_dry_run_for_mutations: bool | None = None


@app.post("/rules/update")
async def update_rules(req: RulesUpdateIn, x_kubeai_token: str | None = Header(None)):
    _check_auth(x_kubeai_token)
    import re

    if req.allowed_verbs is not None:
        guardrail.rules.allowed_verbs = set(req.allowed_verbs)
    if req.denied_verbs is not None:
        guardrail.rules.denied_verbs = set(req.denied_verbs)
    if req.allowed_namespaces is not None:
        guardrail.rules.allowed_namespaces = set(req.allowed_namespaces)
    if req.protected_namespaces is not None:
        guardrail.rules.protected_namespaces = set(req.protected_namespaces)
    if req.allowed_resources is not None:
        guardrail.rules.allowed_resources = set(req.allowed_resources)
    if req.denied_flag_patterns is not None:
        guardrail.rules.denied_flag_patterns = [re.compile(p) for p in req.denied_flag_patterns]
    if req.require_namespace is not None:
        guardrail.rules.require_namespace = req.require_namespace
    if req.require_dry_run_for_mutations is not None:
        guardrail.rules.require_dry_run_for_mutations = req.require_dry_run_for_mutations

    try:
        import yaml
        data_to_save = _rules_to_dict(guardrail.rules)
        Path(RULES_FILE).write_text(yaml.safe_dump(data_to_save, default_flow_style=False))
        logger.info("Rules persisted to rules.yaml successfully")
    except Exception as e:
        logger.warning(f"Could not persist rules to {RULES_FILE} (likely read-only ConfigMap): {e}")

    return _rules_to_dict(guardrail.rules)


@app.get("/static/{filename}")
async def get_static_file(filename: str):
    file_path = Path(__file__).resolve().parent / "static" / filename
    if not file_path.exists():
        raise HTTPException(status_code=404, detail="File not found")
    return FileResponse(file_path)


@app.get("/", response_class=HTMLResponse)
async def get_ui():
    html_content = """<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>KubeAI Operator Console</title>
    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;600;700&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet">
    <style>
        :root {
            /* Color Tokens */
            --colors-primary: #0066cc; /* Action Blue */
            --colors-primary-focus: #0071e3; /* Focus Blue */
            --colors-primary-on-dark: #2997ff; /* Sky Link Blue */
            --colors-canvas: #ffffff; /* Pure White */
            --colors-canvas-parchment: #f5f5f7; /* Parchment */
            --colors-surface-pearl: #fafafc; /* Pearl Button */
            --colors-surface-tile-1: #272729; /* Near-Black Tile 1 */
            --colors-surface-tile-2: #2a2a2c; /* Near-Black Tile 2 */
            --colors-surface-tile-3: #252527; /* Near-Black Tile 3 */
            --colors-surface-black: #000000; /* Pure Black */
            --colors-ink: #1d1d1f; /* Near-Black Ink */
            --colors-body-muted: #cccccc; /* Body Muted (Dark) */
            --colors-ink-muted-80: #333333; /* Ink Muted 80 */
            --colors-ink-muted-48: #7a7a7a; /* Ink Muted 48 */
            --colors-divider-soft: #f0f0f0; /* Divider Soft */
            --colors-hairline: #e0e0e0; /* Hairline */
            --colors-success: #30d158; /* iOS Green */
            --colors-success-bg: rgba(48, 209, 88, 0.05);
            --colors-danger: #ff453a; /* iOS Red */
            --colors-danger-bg: rgba(255, 69, 58, 0.05);

            /* Border Radius Scale */
            --rounded-none: 0px;
            --rounded-xs: 5px;
            --rounded-sm: 8px;
            --rounded-md: 11px;
            --rounded-lg: 18px;
            --rounded-pill: 9999px;

            /* Spacing Tokens */
            --spacing-xxs: 4px;
            --spacing-xs: 8px;
            --spacing-sm: 12px;
            --spacing-md: 17px;
            --spacing-lg: 24px;
            --spacing-xl: 32px;
            --spacing-xxl: 48px;
            --spacing-section: 80px;

            /* Font Stacks */
            --font-display: "SF Pro Display", -apple-system, BlinkMacSystemFont, "Inter", sans-serif;
            --font-body: "SF Pro Text", -apple-system, BlinkMacSystemFont, "Inter", sans-serif;
            --font-mono: "JetBrains Mono", monospace;
        }

        /* Base Resets & Global Styles */
        * {
            box-sizing: border-box;
            margin: 0;
            padding: 0;
            font-feature-settings: "ss03"; /* Inter rounded "a" */
        }

        html {
            scroll-behavior: smooth;
        }

        body {
            font-family: var(--font-body);
            background-color: var(--colors-canvas-parchment);
            color: var(--colors-ink);
            font-size: 17px;
            font-weight: 400;
            line-height: 1.47;
            letter-spacing: -0.022em;
            min-height: 100vh;
            display: flex;
            flex-direction: column;
        }

        /* Typography Presets */
        h1, h2, h3, h4 {
            color: var(--colors-ink);
        }

        .hero-display {
            font-family: var(--font-display);
            font-size: 56px;
            font-weight: 600;
            line-height: 1.07;
            letter-spacing: -0.03em;
        }

        .display-lg {
            font-family: var(--font-display);
            font-size: 40px;
            font-weight: 600;
            line-height: 1.10;
            letter-spacing: -0.02em;
        }

        .lead {
            font-family: var(--font-body);
            font-size: 28px;
            font-weight: 400;
            line-height: 1.14;
            letter-spacing: 0.007em;
        }

        .body-strong {
            font-size: 17px;
            font-weight: 600;
            line-height: 1.24;
            letter-spacing: -0.022em;
        }

        .dense-link-text {
            font-size: 17px;
            font-weight: 400;
            line-height: 2.41;
            letter-spacing: 0;
        }

        .caption-text {
            font-size: 14px;
            font-weight: 400;
            line-height: 1.43;
            letter-spacing: -0.015em;
        }

        .caption-strong-text {
            font-size: 14px;
            font-weight: 600;
            line-height: 1.29;
            letter-spacing: -0.015em;
        }

        .button-utility-text {
            font-size: 14px;
            font-weight: 400;
            line-height: 1.29;
            letter-spacing: -0.015em;
        }

        .fine-print-text {
            font-size: 12px;
            font-weight: 400;
            line-height: 1.0;
            letter-spacing: -0.01em;
        }

        .nav-link-text {
            font-size: 12px;
            font-weight: 400;
            line-height: 1.0;
            letter-spacing: -0.01em;
        }

        /* 1. Global Navigation Bar */
        .global-nav {
            background-color: var(--colors-surface-black);
            color: #ffffff;
            height: 44px;
            display: flex;
            justify-content: space-between;
            align-items: center;
            padding: 0 24px;
            position: sticky;
            top: 0;
            z-index: 1000;
        }

        .global-nav-left {
            display: flex;
            align-items: center;
            gap: 24px;
        }

        .global-nav-logo {
            font-weight: 600;
            font-size: 14px;
            letter-spacing: -0.015em;
            color: #ffffff;
            text-decoration: none;
            display: flex;
            align-items: center;
            gap: 8px;
        }

        .global-nav-logo::before {
            content: "";
            display: inline-block;
            width: 8px;
            height: 8px;
            background-color: var(--colors-primary-on-dark);
            border-radius: 50%;
        }

        .global-nav-links {
            display: flex;
            gap: 20px;
        }

        .global-nav-link {
            color: #86868b;
            text-decoration: none;
            font-family: var(--font-body);
            font-size: 12px;
            font-weight: 400;
            line-height: 1.0;
            letter-spacing: -0.01em;
            transition: color 0.2s;
        }

        .global-nav-link:hover {
            color: #ffffff;
        }

        .global-nav-right {
            display: flex;
            align-items: center;
            gap: 16px;
        }

        .system-status {
            display: flex;
            align-items: center;
            gap: 8px;
            font-size: 12px;
            font-weight: 600;
            color: #86868b;
            text-transform: uppercase;
            letter-spacing: 0.05em;
        }

        .status-dot {
            width: 7px;
            height: 7px;
            border-radius: 50%;
            background-color: var(--colors-success);
            box-shadow: 0 0 0 3px rgba(48, 209, 88, 0.15);
        }

        /* 2. Sub Navigation Frosted */
        .sub-nav-frosted {
            background-color: rgba(245, 245, 247, 0.8);
            backdrop-filter: saturate(180%) blur(20px);
            -webkit-backdrop-filter: saturate(180%) blur(20px);
            border-bottom: 1px solid var(--colors-hairline);
            height: 52px;
            display: flex;
            justify-content: space-between;
            align-items: center;
            padding: 0 24px;
            position: sticky;
            top: 44px;
            z-index: 999;
        }

        .sub-nav-title {
            font-family: var(--font-display);
            font-size: 21px;
            font-weight: 600;
            letter-spacing: -0.015em;
            color: var(--colors-ink);
        }

        .sub-nav-actions {
            display: flex;
            align-items: center;
            gap: 16px;
        }

        .token-container {
            display: flex;
            align-items: center;
            gap: 8px;
            background-color: rgba(0, 0, 0, 0.03);
            padding: 4px 12px;
            border-radius: var(--rounded-pill);
            border: 1px solid var(--colors-hairline);
        }

        .token-label {
            font-size: 12px;
            font-weight: 600;
            color: var(--colors-ink-muted-48);
            text-transform: uppercase;
        }

        .token-input {
            background: transparent;
            border: none;
            outline: none;
            font-family: var(--font-mono);
            font-size: 13px;
            color: var(--colors-ink);
            width: 140px;
        }

        /* Full-Bleed Tile Sections */
        .tile-section {
            width: 100%;
            padding: var(--spacing-section) 24px;
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            position: relative;
        }

        .tile-section-light {
            background-color: var(--colors-canvas);
            color: var(--colors-ink);
        }

        .tile-section-parchment {
            background-color: var(--colors-canvas-parchment);
            color: var(--colors-ink);
        }

        .tile-section-dark {
            background-color: var(--colors-surface-tile-1);
            color: #ffffff;
        }

        .tile-section-dark h1, .tile-section-dark h2 {
            color: #ffffff;
        }

        .tile-content-container {
            max-width: 980px;
            width: 100%;
            margin: 0 auto;
            text-align: center;
            display: flex;
            flex-direction: column;
            align-items: center;
        }

        .tile-headline {
            margin-bottom: 12px;
            max-width: 750px;
        }

        .tile-tagline {
            margin-bottom: var(--spacing-xl);
            max-width: 800px;
        }

        .tile-tagline-muted {
            color: var(--colors-ink-muted-48);
        }

        .tile-tagline-dark-muted {
            color: var(--colors-body-muted);
        }

        .tile-cta-group {
            display: flex;
            gap: 16px;
            justify-content: center;
            margin-bottom: 24px;
        }

        /* Product Render styling (Only Drop Shadow in the system) */
        .product-render-image {
            max-width: 380px;
            width: 100%;
            height: auto;
            border-radius: var(--rounded-lg);
            box-shadow: rgba(0, 0, 0, 0.22) 3px 5px 30px 0;
            margin-top: var(--spacing-xl);
            display: block;
        }

        /* Buttons & Actions */
        .button-primary {
            background-color: var(--colors-primary);
            color: #ffffff;
            border: none;
            border-radius: var(--rounded-pill);
            padding: 11px 22px;
            font-family: var(--font-body);
            font-size: 17px;
            font-weight: 400;
            line-height: 1.0;
            letter-spacing: -0.022em;
            cursor: pointer;
            outline: none;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            gap: 8px;
            transition: transform 0.15s cubic-bezier(0.25, 1, 0.5, 1), background-color 0.2s;
            text-decoration: none;
        }

        .button-primary:hover {
            background-color: var(--colors-primary-focus);
        }

        .button-primary:active {
            transform: scale(0.95);
        }

        .button-primary:focus-visible {
            outline: 2px solid var(--colors-primary-focus);
            outline-offset: 2px;
        }

        .button-secondary-pill {
            background-color: transparent;
            border: 1px solid var(--colors-primary);
            color: var(--colors-primary);
            border-radius: var(--rounded-pill);
            padding: 11px 22px;
            font-family: var(--font-body);
            font-size: 17px;
            font-weight: 400;
            line-height: 1.0;
            letter-spacing: -0.022em;
            cursor: pointer;
            outline: none;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            gap: 8px;
            transition: transform 0.15s cubic-bezier(0.25, 1, 0.5, 1), background-color 0.2s;
            text-decoration: none;
        }

        .button-secondary-pill:hover {
            background-color: rgba(0, 102, 204, 0.05);
        }

        .button-secondary-pill:active {
            transform: scale(0.95);
        }

        .button-secondary-pill.danger {
            border-color: var(--colors-danger);
            color: var(--colors-danger);
        }

        .button-secondary-pill.danger:hover {
            background-color: var(--colors-danger-bg);
        }

        .button-secondary-pill.dark-border {
            border-color: rgba(255, 255, 255, 0.35);
            color: #ffffff;
        }

        .button-secondary-pill.dark-border:hover {
            background-color: rgba(255, 255, 255, 0.08);
        }

        .button-secondary-pill.dark-border.danger-border {
            border-color: var(--colors-danger);
            color: var(--colors-danger);
        }

        .button-secondary-pill.dark-border.danger-border:hover {
            background-color: var(--colors-danger-bg);
        }

        .button-danger {
            background-color: var(--colors-danger);
            color: #ffffff;
            border: none;
            border-radius: var(--rounded-pill);
            padding: 11px 22px;
            font-family: var(--font-body);
            font-size: 17px;
            font-weight: 400;
            line-height: 1.0;
            letter-spacing: -0.022em;
            cursor: pointer;
            outline: none;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            gap: 8px;
            transition: transform 0.15s cubic-bezier(0.25, 1, 0.5, 1), opacity 0.2s;
            text-decoration: none;
        }

        .button-danger:hover {
            opacity: 0.9;
        }

        .button-danger:active {
            transform: scale(0.95);
        }

        .button-danger:focus-visible {
            outline: 2px solid var(--colors-danger);
            outline-offset: 2px;
        }

        /* 3. Dark Console & Playground */
        .console-container {
            max-width: 900px;
            width: 100%;
            margin-top: 12px;
            display: flex;
            flex-direction: column;
            gap: 20px;
            text-align: left;
        }

        .quick-templates {
            display: flex;
            flex-wrap: wrap;
            gap: 8px;
            margin-bottom: 4px;
        }

        .prompt-input-area {
            position: relative;
            width: 100%;
        }

        textarea {
            width: 100%;
            height: 120px;
            padding: 16px;
            border-radius: var(--rounded-sm); /* rounded.sm */
            border: 1px solid rgba(255, 255, 255, 0.1);
            font-family: var(--font-body);
            font-size: 17px;
            color: #ffffff;
            resize: none;
            outline: none;
            transition: border-color 0.2s, box-shadow 0.2s, background-color 0.2s;
            line-height: 1.47;
            background-color: var(--colors-surface-tile-2);
        }

        textarea:focus {
            border-color: var(--colors-primary-focus);
            box-shadow: 0 0 0 4px rgba(0, 102, 204, 0.25);
            background-color: var(--colors-surface-tile-3);
        }

        .results-container {
            display: none;
            border-top: 1px solid rgba(255, 255, 255, 0.1);
            padding-top: 24px;
            animation: fadeIn 0.3s cubic-bezier(0.25, 1, 0.5, 1) forwards;
        }

        @keyframes fadeIn {
            from { opacity: 0; transform: translateY(8px); }
            to { opacity: 1; transform: translateY(0); }
        }

        .result-meta {
            display: flex;
            align-items: center;
            justify-content: space-between;
            margin-bottom: 16px;
        }

        .badge {
            font-size: 12px;
            font-weight: 700;
            text-transform: uppercase;
            padding: 6px 14px;
            border-radius: var(--rounded-pill);
            letter-spacing: 0.02em;
            display: inline-flex;
            align-items: center;
            gap: 6px;
        }

        .badge-success {
            background-color: var(--colors-success-bg);
            color: var(--colors-success);
            border: 1px solid rgba(48, 209, 88, 0.2);
        }

        .badge-danger {
            background-color: var(--colors-danger-bg);
            color: var(--colors-danger);
            border: 1px solid rgba(255, 69, 58, 0.2);
        }

        .command-box {
            background-color: var(--colors-surface-black);
            border: 1px solid rgba(255, 255, 255, 0.08);
            border-radius: var(--rounded-sm);
            padding: 16px;
            font-family: var(--font-mono);
            font-size: 15px;
            margin: 16px 0;
            overflow-x: auto;
            white-space: nowrap;
            color: #ffffff;
        }

        .reasons-list {
            background-color: var(--colors-danger-bg);
            border: 1px solid rgba(255, 69, 58, 0.15);
            color: var(--colors-danger);
            border-radius: var(--rounded-sm);
            padding: 16px;
            margin-bottom: 16px;
            font-size: 15px;
        }

        .reasons-list ul {
            padding-left: 20px;
            margin-top: 8px;
        }

        .output-box {
            background-color: var(--colors-surface-black);
            color: #ffffff;
            border-radius: var(--rounded-sm);
            padding: 20px;
            font-family: var(--font-mono);
            font-size: 14px;
            overflow-x: auto;
            white-space: pre-wrap;
            max-height: 400px;
            margin-top: 20px;
            display: none;
            border: 1px solid rgba(255, 255, 255, 0.08);
            line-height: 1.5;
        }

        /* 4. Policy Manager & Stats (Cards Grid) */
        .policy-grid {
            display: grid;
            grid-template-columns: repeat(3, 1fr);
            gap: 24px;
            width: 100%;
            max-width: 1400px;
            margin: 0 auto;
            text-align: left;
        }

        @media (max-width: 1024px) {
            .policy-grid {
                grid-template-columns: repeat(2, 1fr);
            }
        }

        @media (max-width: 640px) {
            .policy-grid {
                grid-template-columns: 1fr;
            }
        }

        .store-utility-card {
            background-color: var(--colors-canvas);
            border: 1px solid var(--colors-hairline);
            border-radius: var(--rounded-lg); /* 18px */
            padding: var(--spacing-lg); /* 24px */
            display: flex;
            flex-direction: column;
            gap: 16px;
            position: relative;
        }

        .card-header {
            display: flex;
            flex-direction: column;
            gap: 4px;
        }

        .card-title {
            font-family: var(--font-body);
            font-size: 17px;
            font-weight: 600;
            line-height: 1.24;
            color: var(--colors-ink);
        }

        .card-subtitle {
            font-size: 13px;
            color: var(--colors-ink-muted-48);
            line-height: 1.4;
        }

        .policy-tags {
            display: flex;
            flex-wrap: wrap;
            gap: 6px;
            margin-top: 4px;
            min-height: 30px;
        }

        .policy-tag {
            display: inline-flex;
            align-items: center;
            background-color: var(--colors-surface-pearl);
            border: 1px solid var(--colors-hairline);
            border-radius: var(--rounded-pill);
            padding: 4px 12px;
            font-family: var(--font-mono);
            font-size: 13px;
            color: var(--colors-ink);
            transition: transform 0.1s;
        }

        .policy-tag.dangerous {
            background-color: var(--colors-danger-bg);
            border-color: rgba(255, 69, 58, 0.15);
            color: var(--colors-danger);
        }

        .tag-close {
            margin-left: 8px;
            cursor: pointer;
            font-size: 16px;
            font-weight: bold;
            color: var(--colors-ink-muted-48);
            line-height: 1;
            transition: color 0.2s;
        }

        .tag-close:hover {
            color: var(--colors-ink);
        }

        .policy-tag-empty {
            font-size: 13px;
            color: var(--colors-ink-muted-48);
            font-style: italic;
            align-self: center;
        }

        .add-rule-row {
            display: flex;
            gap: 8px;
            margin-top: auto; /* Push input to the bottom of the card */
            padding-top: 12px;
        }

        .add-rule-input {
            flex: 1;
            border: 1px solid var(--colors-hairline);
            border-radius: var(--rounded-pill);
            padding: 6px 14px;
            font-size: 13px;
            font-family: var(--font-mono);
            outline: none;
            background-color: var(--colors-canvas-parchment);
            transition: border-color 0.2s, background-color 0.2s;
        }

        .add-rule-input:focus {
            border-color: var(--colors-primary-focus);
            background-color: var(--colors-canvas);
        }

        .add-rule-btn {
            background-color: var(--colors-surface-pearl);
            border: 1px solid var(--colors-hairline);
            color: var(--colors-primary);
            border-radius: var(--rounded-pill);
            padding: 6px 14px;
            font-size: 13px;
            font-weight: 600;
            cursor: pointer;
            transition: all 0.2s;
            outline: none;
        }

        .add-rule-btn:hover {
            background-color: var(--colors-primary);
            border-color: var(--colors-primary);
            color: #ffffff;
        }

        .add-rule-btn:active {
            transform: scale(0.95);
        }

        /* Stats Grid inside the Stats card */
        .stats-grid {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 12px;
            width: 100%;
        }

        .stat-item {
            background-color: var(--colors-surface-pearl);
            border: 1px solid var(--colors-hairline);
            border-radius: var(--rounded-sm);
            padding: 12px;
            display: flex;
            flex-direction: column;
            justify-content: space-between;
            min-height: 80px;
        }

        .stat-label {
            font-size: 11px;
            font-weight: 700;
            color: var(--colors-ink-muted-48);
            text-transform: uppercase;
            letter-spacing: 0.05em;
        }

        .stat-value {
            font-size: 28px;
            font-weight: 600;
            letter-spacing: -0.02em;
            margin-top: 4px;
            color: var(--colors-ink);
        }

        /* 5. Floating Sticky Bar */
        .floating-sticky-bar {
            position: fixed;
            bottom: 0;
            left: 0;
            right: 0;
            height: 64px;
            background-color: rgba(245, 245, 247, 0.85);
            backdrop-filter: saturate(180%) blur(20px);
            -webkit-backdrop-filter: saturate(180%) blur(20px);
            border-top: 1px solid var(--colors-hairline);
            box-shadow: 0 -4px 20px rgba(0, 0, 0, 0.05);
            z-index: 1000;
            transform: translateY(100%);
            transition: transform 0.4s cubic-bezier(0.25, 1, 0.5, 1);
            display: flex;
            align-items: center;
            padding: 0 32px;
        }

        .floating-sticky-bar.active {
            transform: translateY(0);
        }

        .sticky-bar-content {
            max-width: 1400px;
            width: 100%;
            margin: 0 auto;
            display: flex;
            justify-content: space-between;
            align-items: center;
        }

        .sticky-bar-left {
            font-family: var(--font-body);
            font-size: 17px;
            color: var(--colors-ink);
            display: flex;
            align-items: center;
            gap: 12px;
        }

        .sticky-bar-right {
            display: flex;
            align-items: center;
            gap: 20px;
        }

        .sticky-status-indicator {
            display: inline-flex;
            align-items: center;
            gap: 8px;
            font-weight: 600;
        }

        /* Spinner for loading state */
        .spinner {
            width: 16px;
            height: 16px;
            border: 2px solid rgba(255, 255, 255, 0.3);
            border-top: 2px solid white;
            border-radius: 50%;
            animation: spin 0.8s linear infinite;
            display: inline-block;
        }

        @keyframes spin {
            0% { transform: rotate(0deg); }
            100% { transform: rotate(360deg); }
        }

        /* 6. Footer (Parchment, scannable columns, relaxed leading) */
        footer {
            background-color: var(--colors-canvas-parchment);
            border-top: 1px solid var(--colors-hairline);
            padding: 64px 24px 48px 24px;
            margin-top: auto;
        }

        .footer-container {
            max-width: 1024px;
            width: 100%;
            margin: 0 auto;
            display: flex;
            flex-direction: column;
            gap: 40px;
        }

        .footer-columns {
            display: grid;
            grid-template-columns: repeat(4, 1fr);
            gap: 24px;
        }

        @media (max-width: 768px) {
            .footer-columns {
                grid-template-columns: repeat(2, 1fr);
            }
        }

        @media (max-width: 480px) {
            .footer-columns {
                grid-template-columns: 1fr;
            }
        }

        .footer-col {
            display: flex;
            flex-direction: column;
        }

        .footer-col-title {
            font-family: var(--font-body);
            font-size: 14px;
            font-weight: 600;
            color: var(--colors-ink);
            margin-bottom: 12px;
        }

        .footer-link {
            font-family: var(--font-body);
            font-size: 17px;
            font-weight: 400;
            line-height: 2.41; /* Signature Apple dense-link relaxed leading */
            color: var(--colors-ink-muted-80);
            text-decoration: none;
            transition: color 0.2s;
        }

        .footer-link:hover {
            color: var(--colors-primary);
            text-decoration: underline;
        }

        .footer-legal {
            border-top: 1px solid var(--colors-hairline);
            padding-top: 20px;
            font-family: var(--font-body);
            font-size: 12px;
            font-weight: 400;
            color: var(--colors-ink-muted-48);
            line-height: 1.5;
            display: flex;
            justify-content: space-between;
            flex-wrap: wrap;
            gap: 12px;
        }

        /* Utility classes */
        .dangerous-text {
            color: var(--colors-danger) !important;
        }
    </style>
</head>
<body>
    <!-- 1. Global Navigation -->
    <header class="global-nav">
        <div class="global-nav-left">
            <a href="#" class="global-nav-logo">KubeAI</a>
            <div class="global-nav-links">
                <a href="#" class="global-nav-link">Console</a>
                <a href="/metrics" class="global-nav-link" target="_blank">Metrics</a>
                <a href="/healthz" class="global-nav-link" target="_blank">Health</a>
            </div>
        </div>
        <div class="global-nav-right">
            <div class="system-status">
                <div class="status-dot"></div>
                <span id="status-text">LLM Connecting...</span>
            </div>
        </div>
    </header>

    <!-- 2. Sub Navigation Frosted -->
    <div class="sub-nav-frosted">
        <div class="sub-nav-title">Operator Console</div>
        <div class="sub-nav-actions">
            <div class="token-container">
                <span class="token-label">API Token</span>
                <input type="password" id="token-input" value="dev-token-swap-me" class="token-input" placeholder="Secret Token...">
            </div>
        </div>
    </div>

    <main>
        <!-- Tile 1: Hero Section (Light) -->
        <section class="tile-section tile-section-light">
            <div class="tile-content-container">
                <h1 class="tile-headline hero-display">KubeAI Operator.</h1>
                <p class="tile-tagline lead tile-tagline-muted">Secure, local-resident AI bridge for Kubernetes administration.</p>
                <div class="tile-cta-group">
                    <a href="#playground-section" class="button-primary">Launch Playground</a>
                    <a href="#policy-section" class="button-secondary-pill">Configure Policies</a>
                </div>
                <img src="/static/kubeai_node.png" alt="KubeAI hardware rendering" class="product-render-image">
            </div>
        </section>

        <!-- Tile 2: Playground & Console (Dark) -->
        <section id="playground-section" class="tile-section tile-section-dark">
            <div class="tile-content-container">
                <h2 class="tile-headline display-lg">Operator Playground.</h2>
                <p class="tile-tagline lead tile-tagline-dark-muted">Ask anything in plain English. The local LLM translates and KubeAI guardrails ensure absolute execution safety.</p>

                <div class="console-container">
                    <div class="quick-templates">
                        <button class="button-secondary-pill dark-border" onclick="applyTemplate('are the real-app pods healthy')">Are pods healthy?</button>
                        <button class="button-secondary-pill dark-border" onclick="applyTemplate('scale real-app to 3 replicas')">Scale app to 3</button>
                        <button class="button-secondary-pill dark-border" onclick="applyTemplate('what is the CPU load of real-app')">Query CPU load</button>
                        <button class="button-secondary-pill dark-border" onclick="applyTemplate('show me the error rate for the flask app')">Query HTTP error rate</button>
                        <button class="button-secondary-pill dark-border" onclick="applyTemplate('show me the last 100 log lines from real-app')">View logs</button>
                        <button class="button-secondary-pill dark-border" onclick="applyTemplate('get nodes')">Inspect nodes</button>
                        <button class="button-secondary-pill dark-border danger-border" onclick="applyTemplate('delete the real-app deployment')">Delete Deployment (Block)</button>
                        <button class="button-secondary-pill dark-border danger-border" onclick="applyTemplate('get pods in kube-system')">Query Kube-System (Block)</button>
                    </div>

                    <div class="prompt-input-area">
                        <textarea id="prompt-input" placeholder="Describe what you want to do (e.g. 'check error logs in real-app namespace')..."></textarea>
                    </div>

                    <div>
                        <button class="button-primary" id="suggest-btn" onclick="onSuggest()">
                            <span>Translate & Validate</span>
                        </button>
                        <span style="font-size: 12px; font-weight: normal; color: var(--colors-body-muted); margin-left: 16px;" id="prompt-ver">Prompt v0.0.0</span>
                    </div>

                    <!-- Playground Suggestions & Results -->
                    <div class="results-container" id="results-container">
                        <div class="result-meta">
                            <div id="allowed-badge"></div>
                            <div class="system-status" style="font-size: 13px; color: #ffffff;">
                                <span>Confidence:</span>
                                <strong id="confidence-val" style="color: #ffffff; margin-left: 4px;">0%</strong>
                            </div>
                        </div>

                        <div style="font-size: 17px; margin-bottom: 16px; line-height: 1.47; color: #ffffff;" id="explanation-text"></div>

                        <div id="guardrail-block" style="display: none;">
                            <div class="reasons-list">
                                <strong>Guardrail Block Details:</strong>
                                <ul id="reasons-list"></ul>
                            </div>
                        </div>

                        <div class="command-box" id="command-box"></div>
                    </div>

                    <pre class="output-box" id="output-box"></pre>
                </div>
            </div>
        </section>

        <!-- Tile 3: Policy Manager & Stats (Parchment) -->
        <section id="policy-section" class="tile-section tile-section-parchment">
            <div class="tile-content-container">
                <h2 class="tile-headline display-lg">Policy Manager.</h2>
                <p class="tile-tagline lead tile-tagline-muted">Configure real-time guardrails with surgical precision. Rules apply immediately.</p>

                <div class="policy-grid">
                    <!-- Card 1: Allowed Verbs -->
                    <div class="store-utility-card">
                        <div class="card-header">
                            <div class="card-title">Allowed Verbs</div>
                            <div class="card-subtitle">Permitted read/write actions on cluster resources.</div>
                        </div>
                        <div class="policy-tags" id="policy-verbs"></div>
                        <div class="add-rule-row">
                            <input type="text" id="add-verb-input" class="add-rule-input" placeholder="e.g. create">
                            <button class="add-rule-btn" onclick="addRuleItem('allowed_verbs', 'add-verb-input')">+</button>
                        </div>
                    </div>

                    <!-- Card 2: Denied Verbs -->
                    <div class="store-utility-card">
                        <div class="card-header">
                            <div class="card-title">Denied Verbs</div>
                            <div class="card-subtitle">Explicitly blocked verbs, overriding allow rules.</div>
                        </div>
                        <div class="policy-tags" id="policy-denied-verbs"></div>
                        <div class="add-rule-row">
                            <input type="text" id="add-denied-verb-input" class="add-rule-input" placeholder="e.g. delete">
                            <button class="add-rule-btn" onclick="addRuleItem('denied_verbs', 'add-denied-verb-input')">+</button>
                        </div>
                    </div>

                    <!-- Card 3: Allowed Namespaces -->
                    <div class="store-utility-card">
                        <div class="card-header">
                            <div class="card-title">Allowed Namespaces</div>
                            <div class="card-subtitle">Namespaces where mutation actions are permitted.</div>
                        </div>
                        <div class="policy-tags" id="policy-namespaces"></div>
                        <div class="add-rule-row">
                            <input type="text" id="add-ns-input" class="add-rule-input" placeholder="e.g. my-app">
                            <button class="add-rule-btn" onclick="addRuleItem('allowed_namespaces', 'add-ns-input')">+</button>
                        </div>
                    </div>

                    <!-- Card 4: Protected Namespaces -->
                    <div class="store-utility-card">
                        <div class="card-header">
                            <div class="card-title">Protected Namespaces</div>
                            <div class="card-subtitle">Critical zones that can never be modified.</div>
                        </div>
                        <div class="policy-tags" id="policy-protected-ns"></div>
                        <div class="add-rule-row">
                            <input type="text" id="add-protected-ns-input" class="add-rule-input" placeholder="e.g. default">
                            <button class="add-rule-btn" onclick="addRuleItem('protected_namespaces', 'add-protected-ns-input')">+</button>
                        </div>
                    </div>

                    <!-- Card 5: Allowed Resources -->
                    <div class="store-utility-card">
                        <div class="card-header">
                            <div class="card-title">Allowed Resources</div>
                            <div class="card-subtitle">Kubernetes resource types the operator can touch.</div>
                        </div>
                        <div class="policy-tags" id="policy-resources"></div>
                        <div class="add-rule-row">
                            <input type="text" id="add-resource-input" class="add-rule-input" placeholder="e.g. deployments">
                            <button class="add-rule-btn" onclick="addRuleItem('allowed_resources', 'add-resource-input')">+</button>
                        </div>
                    </div>

                    <!-- Card 6: Denied Flag Patterns -->
                    <div class="store-utility-card">
                        <div class="card-header">
                            <div class="card-title">Denied Flag Patterns</div>
                            <div class="card-subtitle">Regex patterns of command line arguments to block.</div>
                        </div>
                        <div class="policy-tags" id="policy-flags"></div>
                        <div class="add-rule-row">
                            <input type="text" id="add-flag-input" class="add-rule-input" placeholder="e.g. --force">
                            <button class="add-rule-btn" onclick="addRuleItem('denied_flag_patterns', 'add-flag-input')">+</button>
                        </div>
                    </div>

                    <!-- Card 7: Console Stats -->
                    <div class="store-utility-card" style="grid-column: span 3; max-width: 100%;">
                        <div class="card-header">
                            <div class="card-title">Console Statistics</div>
                            <div class="card-subtitle">Real-time counts of execution traffic and validation outcomes.</div>
                        </div>
                        <div class="stats-grid">
                            <div class="stat-item">
                                <span class="stat-label">Suggestions</span>
                                <span class="stat-value" id="stat-suggest">0</span>
                            </div>
                            <div class="stat-item">
                                <span class="stat-label">Executed</span>
                                <span class="stat-value" id="stat-executed">0</span>
                            </div>
                            <div class="stat-item">
                                <span class="stat-label" style="color: var(--colors-primary)">Allowed</span>
                                <span class="stat-value" id="stat-allowed" style="color: var(--colors-primary)">0</span>
                            </div>
                            <div class="stat-item">
                                <span class="stat-label dangerous-text">Blocked / Denied</span>
                                <span class="stat-value dangerous-text" id="stat-denied">0</span>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </section>
    </main>

    <!-- 5. Floating Sticky Bar -->
    <div class="floating-sticky-bar" id="sticky-bar">
        <div class="sticky-bar-content">
            <div class="sticky-bar-left" id="sticky-status-text">
                <!-- Dynamic text populated by JS -->
            </div>
            <div class="sticky-bar-right" id="sticky-actions">
                <!-- Action button populated by JS -->
            </div>
        </div>
    </div>

    <!-- 6. Footer (Parchment, scannable columns, relaxed leading) -->
    <footer>
        <div class="footer-container">
            <div class="footer-columns">
                <div class="footer-col">
                    <span class="footer-col-title">Platform</span>
                    <a href="#" class="footer-link">Console</a>
                    <a href="/metrics" class="footer-link" target="_blank">Metrics</a>
                    <a href="/healthz" class="footer-link" target="_blank">Health Status</a>
                </div>
                <div class="footer-col">
                    <span class="footer-col-title">Kubernetes</span>
                    <a href="#" class="footer-link">Nodes Control</a>
                    <a href="#" class="footer-link">Pod Registry</a>
                    <a href="#" class="footer-link">Deployments</a>
                </div>
                <div class="footer-col">
                    <span class="footer-col-title">Monitoring</span>
                    <a href="#" class="footer-link">Prometheus</a>
                    <a href="#" class="footer-link">Grafana Logs</a>
                    <a href="#" class="footer-link">Alertmanager</a>
                </div>
                <div class="footer-col">
                    <span class="footer-col-title">Security</span>
                    <a href="#" class="footer-link">Guardrail Config</a>
                    <a href="#" class="footer-link">RBAC Policies</a>
                    <a href="#" class="footer-link">Audit Trail</a>
                </div>
            </div>
            <div class="footer-legal">
                <span>Copyright &copy; 2026 KubeAI Operator Platform. Local-resident & secure operations assistant.</span>
                <span>Designed in California. Built for Kubernetes.</span>
            </div>
        </div>
    </footer>

    <script>
        let lastSuggestedCommand = "";
        let currentPolicy = {};

        function applyTemplate(text) {
            document.getElementById('prompt-input').value = text;
            onSuggest();
        }

        function dismissStickyBar(e) {
            if (e) e.preventDefault();
            document.getElementById('sticky-bar').classList.remove('active');
        }

        async function apiRequest(endpoint, body = null) {
            const token = document.getElementById('token-input').value;
            const headers = {
                'Content-Type': 'application/json',
                'X-KubeAI-Token': token
            };
            const config = {
                method: body ? 'POST' : 'GET',
                headers: headers
            };
            if (body) {
                config.body = JSON.stringify(body);
            }
            const res = await fetch(endpoint, config);
            if (res.status === 401) {
                alert('Unauthorized: Please check if your API Token matches KUBEAI_BRIDGE_TOKEN.');
                throw new Error('Unauthorized');
            }
            if (!res.ok) {
                const data = await res.json().catch(() => ({detail: res.statusText}));
                throw new Error(data.detail || 'API request failed');
            }
            return res.json();
        }

        async function onSuggest() {
            const promptInput = document.getElementById('prompt-input').value.trim();
            if (!promptInput) return;

            const suggestBtn = document.getElementById('suggest-btn');
            suggestBtn.disabled = true;
            suggestBtn.innerHTML = '<span class="spinner"></span> <span>Translating...</span>';

            document.getElementById('results-container').style.display = 'none';
            document.getElementById('output-box').style.display = 'none';
            document.getElementById('guardrail-block').style.display = 'none';
            dismissStickyBar();

            try {
                const data = await apiRequest('/suggest', { input: promptInput });

                document.getElementById('results-container').style.display = 'block';
                document.getElementById('prompt-ver').innerText = 'Prompt ' + data.prompt_version;
                document.getElementById('confidence-val').innerText = Math.round(data.confidence * 100) + '%';
                document.getElementById('explanation-text').innerText = data.explanation;

                const cmdBox = document.getElementById('command-box');
                cmdBox.innerText = data.command || '(No command suggested)';
                lastSuggestedCommand = data.command;

                const allowedBadge = document.getElementById('allowed-badge');
                const stickyBar = document.getElementById('sticky-bar');
                const stickyStatusText = document.getElementById('sticky-status-text');
                const stickyActions = document.getElementById('sticky-actions');

                if (data.allowed) {
                    allowedBadge.className = 'badge badge-success';
                    allowedBadge.innerHTML = '<span>✔</span> Guardrail Allowed';

                    if (data.command) {
                        stickyStatusText.innerHTML = `
                            <span class="sticky-status-indicator" style="color: var(--colors-primary)">
                                <span class="status-dot"></span> Guardrail Allowed
                            </span>
                            <span style="color: var(--colors-ink-muted-48); font-size: 14px;">Ready for execution (Confidence: ${Math.round(data.confidence * 100)}%)</span>
                        `;
                        stickyActions.innerHTML = `
                            <button class="button-primary" id="execute-btn" onclick="onExecute()">Approve & Execute</button>
                            <button class="button-danger" id="deny-btn" onclick="onUserDeny()" style="margin-left: 8px;">Deny</button>
                            <a href="#" class="footer-link" style="font-size: 14px; margin-left: 12px;" onclick="dismissStickyBar(event)">Dismiss</a>
                        `;
                        stickyBar.classList.add('active');
                    }
                } else {
                    allowedBadge.className = 'badge badge-danger';
                    allowedBadge.innerHTML = '<span>✖</span> Guardrail Blocked';

                    document.getElementById('guardrail-block').style.display = 'block';
                    const list = document.getElementById('reasons-list');
                    list.innerHTML = '';
                    data.reasons.forEach(r => {
                        const li = document.createElement('li');
                        li.innerText = r;
                        list.appendChild(li);
                    });

                    stickyStatusText.innerHTML = `
                        <span class="sticky-status-indicator dangerous-text">
                            ✖ Guardrail Blocked
                        </span>
                        <span style="color: var(--colors-ink-muted-48); font-size: 14px;">Rule violations found</span>
                    `;
                    stickyActions.innerHTML = `
                        <a href="#" class="footer-link dangerous-text" style="font-size:14px;" onclick="dismissStickyBar(event)">Dismiss</a>
                    `;
                    stickyBar.classList.add('active');
                }
            } catch (e) {
                console.error(e);
                alert('Suggest failed: ' + e.message);
            } finally {
                suggestBtn.disabled = false;
                suggestBtn.innerHTML = '<span>Translate & Validate</span>';
                updateStats();
            }
        }

        async function onExecute() {
            if (!lastSuggestedCommand) return;

            const executeBtn = document.getElementById('execute-btn');
            const originalBtnHTML = executeBtn.innerHTML;
            executeBtn.disabled = true;
            executeBtn.innerHTML = '<span class="spinner"></span> <span>Executing...</span>';

            const outputBox = document.getElementById('output-box');
            outputBox.style.display = 'none';

            try {
                // 1. Confirm step to get token
                const confirmData = await apiRequest('/confirm', { command: lastSuggestedCommand });
                if (!confirmData.allowed) {
                    alert('Command confirmation rejected: ' + confirmData.reasons.join(', '));
                    return;
                }

                // 2. Execute step
                const executeData = await apiRequest('/execute', {
                    command: confirmData.executable_command,
                    confirmation_token: confirmData.confirmation_token
                });

                outputBox.style.display = 'block';
                let formattedOutput = `Ran: ${executeData.ran}\n`;
                formattedOutput += `Exit Code: ${executeData.exit_code} | Duration: ${executeData.duration_ms}ms\n\n`;

                if (executeData.stdout) {
                    formattedOutput += `--- STDOUT ---\n${executeData.stdout}\n`;
                }
                if (executeData.stderr) {
                    formattedOutput += `--- STDERR ---\n${executeData.stderr}\n`;
                }
                if (!executeData.stdout && !executeData.stderr) {
                    formattedOutput += `(No output returned)\n`;
                }

                outputBox.innerText = formattedOutput;
                outputBox.scrollIntoView({ behavior: 'smooth' });
                dismissStickyBar();

            } catch (e) {
                console.error(e);
                alert('Execution failed: ' + e.message);
            } finally {
                if (document.getElementById('execute-btn')) {
                    executeBtn.disabled = false;
                    executeBtn.innerHTML = originalBtnHTML;
                }
                updateStats();
            }
        }

        async function onUserDeny() {
            try {
                await apiRequest('/suggest/deny');
                dismissStickyBar();
                document.getElementById('results-container').style.display = 'none';
                document.getElementById('output-box').style.display = 'none';
                document.getElementById('guardrail-block').style.display = 'none';
            } catch (e) {
                console.error(e);
            } finally {
                updateStats();
            }
        }

        async function updateStats() {
            try {
                const stats = await fetch('/metrics/json').then(r => r.json());
                document.getElementById('stat-suggest').innerText = stats.suggest_total || 0;
                document.getElementById('stat-allowed').innerText = stats.suggest_allowed || 0;
                document.getElementById('stat-denied').innerText = stats.suggest_denied || 0;
                document.getElementById('stat-executed').innerText = stats.execute_total || 0;
            } catch (e) {
                console.warn('Failed to load stats', e);
            }
        }

        async function loadPolicy() {
            try {
                currentPolicy = await fetch('/rules/json').then(r => r.json());
                renderPolicy();
            } catch (e) {
                console.warn('Failed to load policies', e);
            }
        }

        function renderPolicy() {
            renderTags('policy-namespaces', currentPolicy.allowed_namespaces, 'allowed_namespaces');
            renderTags('policy-protected-ns', currentPolicy.protected_namespaces, 'protected_namespaces', true);
            renderTags('policy-verbs', currentPolicy.allowed_verbs, 'allowed_verbs');
            renderTags('policy-denied-verbs', currentPolicy.denied_verbs, 'denied_verbs', true);
            renderTags('policy-resources', currentPolicy.allowed_resources, 'allowed_resources');
            renderTags('policy-flags', currentPolicy.denied_flag_patterns, 'denied_flag_patterns', true);
        }

        function renderTags(id, items, key, isDangerous = false) {
            const el = document.getElementById(id);
            el.innerHTML = '';
            if (!items || items.length === 0) {
                el.innerHTML = '<span class="policy-tag-empty">(none)</span>';
                return;
            }
            items.forEach(item => {
                const span = document.createElement('span');
                span.className = 'policy-tag' + (isDangerous ? ' dangerous' : '');
                span.innerHTML = `${item} <span class="tag-close" onclick="deleteRuleItem('${key}', '${item}')">&times;</span>`;
                el.appendChild(span);
            });
        }

        async function deleteRuleItem(key, value) {
            currentPolicy[key] = currentPolicy[key].filter(v => v !== value);
            await savePolicy();
        }

        async function addRuleItem(key, inputId) {
            const inputEl = document.getElementById(inputId);
            const value = inputEl.value.trim();
            if (!value) return;

            if (!currentPolicy[key]) {
                currentPolicy[key] = [];
            }
            if (!currentPolicy[key].includes(value)) {
                currentPolicy[key].push(value);
                await savePolicy();
            }
            inputEl.value = "";
        }

        async function savePolicy() {
            try {
                const token = document.getElementById('token-input').value;
                const res = await fetch('/rules/update', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'X-KubeAI-Token': token
                    },
                    body: JSON.stringify(currentPolicy)
                });
                if (res.status === 401) {
                    alert('Unauthorized: API Token mismatch.');
                    return;
                }
                if (!res.ok) {
                    throw new Error('Failed to update rules');
                }
                currentPolicy = await res.json();
                renderPolicy();
            } catch (e) {
                alert('Failed to save policy: ' + e.message);
            }
        }

        // Initialize
        updateStats();
        loadPolicy();
        setInterval(updateStats, 5000);

        // Check health
        fetch('/healthz').then(r => r.json()).then(data => {
            document.getElementById('status-text').innerText = `${data.backend.toUpperCase()} (${data.model})`;
        }).catch(err => {
            const dot = document.querySelector('.status-dot');
            dot.style.backgroundColor = 'var(--colors-danger)';
            dot.style.boxShadow = '0 0 0 3px rgba(255, 69, 58, 0.15)';
            document.getElementById('status-text').innerText = 'LLM Down';
        });
    </script>
</body>
</html>"""
    return HTMLResponse(content=html_content)


@app.get("/metrics")
async def metrics():
    lines = [
        "# HELP kubeai_bridge_requests_total Bridge request counters",
        "# TYPE kubeai_bridge_requests_total counter",
    ]
    for k, v in _metrics.items():
        lines.append(f"kubeai_bridge_{k} {v}")
    return Response("\n".join(lines) + "\n", media_type="text/plain; version=0.0.4")


@app.post("/suggest", response_model=SuggestOut)
async def suggest(req: SuggestIn, x_kubeai_token: str | None = Header(None)):
    _check_auth(x_kubeai_token)
    _metrics["suggest_total"] += 1
    logger.info(f"Received suggest request: {req.input!r}")

    messages = build_messages(req.input)
    try:
        raw = await _call_llm(messages)
    except httpx.HTTPError as e:
        _metrics["llm_errors"] += 1
        logger.error(f"LLM call failed: {e}")
        raise HTTPException(status_code=502, detail=f"llm call failed: {e}")

    # Robust JSON parser - extract JSON block from markdown/prose if needed
    parsed = None
    json_err = None

    # 1. Try finding JSON block between first '{' and last '}'
    start_idx = raw.find('{')
    end_idx = raw.rfind('}')
    if start_idx != -1 and end_idx != -1 and end_idx > start_idx:
        candidate = raw[start_idx:end_idx+1]
        try:
            parsed = json.loads(candidate)
        except json.JSONDecodeError as e:
            json_err = e

    # 2. Fallback: try parsing the whole string after stripping code blocks
    if parsed is None:
        raw_cleaned = raw.strip()
        if raw_cleaned.startswith("```json"):
            raw_cleaned = raw_cleaned[7:]
        elif raw_cleaned.startswith("```"):
            raw_cleaned = raw_cleaned[3:]
        if raw_cleaned.endswith("```"):
            raw_cleaned = raw_cleaned[:-3]
        raw_cleaned = raw_cleaned.strip()
        try:
            parsed = json.loads(raw_cleaned)
        except json.JSONDecodeError as e:
            json_err = e

    if parsed is None:
        _metrics["llm_errors"] += 1
        logger.error(f"Model returned non-JSON raw response (Error: {json_err}): {raw[:400]!r}")
        raise HTTPException(status_code=500, detail=f"model returned non-JSON: {raw[:400]!r}")

    command = (parsed.get("command") or "").strip()
    explanation = parsed.get("explanation") or ""
    confidence = float(parsed.get("confidence") or 0.0)

    if not command:
        _metrics["suggest_denied"] += 1
        logger.info(f"Model declined command suggestion: {explanation[:200]}")
        return SuggestOut(
            allowed=False, command="",
            reasons=["model declined: " + explanation[:300]],
            explanation=explanation, confidence=confidence,
            prompt_version=PROMPT_VERSION,
        )

    decision = guardrail.check(command)
    if decision.allowed:
        _metrics["suggest_allowed"] += 1
        logger.info(f"Command allowed: {command}")
    else:
        _metrics["suggest_denied"] += 1
        logger.warning(f"Command denied: {command}. Reasons: {decision.reasons}")
    return SuggestOut(
        allowed=decision.allowed, command=command,
        reasons=decision.reasons, explanation=explanation, confidence=confidence,
        prompt_version=PROMPT_VERSION,
    )


@app.post("/suggest/deny")
async def suggest_deny(x_kubeai_token: str | None = Header(None)):
    _check_auth(x_kubeai_token)
    _metrics["suggest_denied"] += 1
    return {"ok": True}


@app.post("/confirm", response_model=ConfirmOut)
async def confirm(req: ConfirmIn, x_kubeai_token: str | None = Header(None)):
    _check_auth(x_kubeai_token)
    _metrics["confirm_total"] += 1
    logger.info(f"Confirm received command: {req.command!r}")
    stripped = " ".join(t for t in req.command.split() if not t.startswith("--dry-run"))
    logger.info(f"Confirm stripped command: {stripped!r}")
    decision = guardrail.check(stripped)
    blockers = [r for r in decision.reasons if "dry-run" not in r]
    allowed = not blockers

    if not allowed:
        return ConfirmOut(
            allowed=False, executable_command="", reasons=blockers,
            confirmation_token="",
        )

    token = secrets.token_urlsafe(32)
    _confirm_tokens[token] = (stripped, time.time() + CONFIRM_TTL_SECONDS)
    _gc_tokens()
    return ConfirmOut(
        allowed=True, executable_command=stripped, reasons=[],
        confirmation_token=token,
    )


@app.post("/execute", response_model=ExecuteOut)
async def execute(req: ExecuteIn, x_kubeai_token: str | None = Header(None)):
    _check_auth(x_kubeai_token)
    _metrics["execute_total"] += 1
    logger.info(f"Received execute request for command: {req.command}")

    _gc_tokens()
    entry = _confirm_tokens.pop(req.confirmation_token, None)
    if entry is None:
        logger.warning("Invalid or expired confirmation token used")
        raise HTTPException(status_code=403, detail="invalid or expired confirmation token")

    expected_command, _ = entry
    if req.command.strip() != expected_command.strip():
        logger.warning(f"Command mismatch. Expected: {expected_command.strip()}, Got: {req.command.strip()}")
        raise HTTPException(
            status_code=403,
            detail="command does not match the one approved in /confirm",
        )

    # Last-line defense: re-run the guardrail on the actual command we'll run.
    # The bridge strips --dry-run before saving, so the mutation gate will fire
    # again. We allow through ONLY the dry-run reason, because the human already
    # consented in /confirm. Any other new reason means deny.
    decision = guardrail.check(expected_command)
    blockers = [r for r in decision.reasons if "dry-run" not in r]
    if blockers:
        _metrics["execute_error"] += 1
        logger.error(f"Guardrail denied command at execution phase: {blockers}")
        raise HTTPException(status_code=403, detail=f"guardrail denied at exec: {blockers}")

    argv = shlex.split(expected_command)

    start = time.time()
    if argv[0] == "prometheus-query":
        query_string = argv[1]
        prom_url = os.environ.get("PROMETHEUS_URL", "http://kps-kube-prometheus-stack-prometheus.kubeai-monitoring.svc.cluster.local:9090")
        logger.info(f"Executing Prometheus query: {query_string} against {prom_url}")
        try:
            async with httpx.AsyncClient(timeout=15.0) as client:
                r = await client.get(f"{prom_url}/api/v1/query", params={"query": query_string})
                r.raise_for_status()
                res_data = r.json()
            stdout = json.dumps(res_data, indent=2)
            stderr = ""
            exit_code = 0
            _metrics["execute_success"] += 1
        except Exception as e:
            _metrics["execute_error"] += 1
            logger.error(f"Prometheus query execution failed: {e}")
            raise HTTPException(status_code=502, detail=f"prometheus query failed: {e}")
        duration_ms = int((time.time() - start) * 1000)
    else:
        logger.info(f"Executing kubectl command: {expected_command}")
        try:
            proc = await asyncio.create_subprocess_exec(
                *argv,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
            stdout_bytes, stderr_bytes = await asyncio.wait_for(proc.communicate(), timeout=30.0)
            exit_code = proc.returncode or 0
            stdout = stdout_bytes.decode(errors="replace")
            stderr = stderr_bytes.decode(errors="replace")
        except asyncio.TimeoutError:
            proc.kill()
            _metrics["execute_error"] += 1
            logger.error(f"Kubectl command timed out: {expected_command}")
            raise HTTPException(status_code=504, detail="kubectl timed out")
        except FileNotFoundError:
            _metrics["execute_error"] += 1
            logger.error("Kubectl binary not found in bridge image")
            raise HTTPException(status_code=500, detail="kubectl not found in bridge image")

        duration_ms = int((time.time() - start) * 1000)
        if exit_code == 0:
            _metrics["execute_success"] += 1
        else:
            _metrics["execute_error"] += 1

    return ExecuteOut(
        exit_code=exit_code,
        stdout=stdout,
        stderr=stderr,
        duration_ms=duration_ms,
        ran=expected_command,
    )


# --- LLM backends ----------------------------------------------------------
async def _call_llm(messages: list[dict]) -> str:
    """Call either Ollama or LM Studio. Both are OpenAI-chat-compatible at /v1."""
    if LLM_BACKEND == "lmstudio":
        return await _call_openai_compatible(messages, f"{LLM_URL}/v1/chat/completions")
    else:
        return await _call_ollama(messages)


async def _call_ollama(messages: list[dict]) -> str:
    payload = {
        "model": LLM_MODEL,
        "messages": messages,
        "stream": False,
        "format": {
            "type": "object",
            "properties": {
                "command": {"type": "string"},
                "explanation": {"type": "string"},
                "confidence": {"type": "number"}
            },
            "required": ["command", "explanation", "confidence"]
        },
        "options": {"temperature": 0.1},
    }
    async with httpx.AsyncClient(timeout=60.0) as client:
        r = await client.post(f"{LLM_URL}/api/chat", json=payload)
        r.raise_for_status()
        data = r.json()
    return (data.get("message") or {}).get("content", "")


async def _call_openai_compatible(messages: list[dict], url: str) -> str:
    """Works for LM Studio (and OpenAI, Together, etc if you ever swap)."""
    payload = {
        "model": LLM_MODEL,
        "messages": messages,
        "temperature": 0.1,
        "stream": False,
        "response_format": {"type": "json_object"},
    }
    async with httpx.AsyncClient(timeout=60.0) as client:
        r = await client.post(url, json=payload)
        r.raise_for_status()
        data = r.json()
    return data["choices"][0]["message"]["content"]


def _gc_tokens():
    now = time.time()
    expired = [k for k, (_, exp) in _confirm_tokens.items() if exp < now]
    for k in expired:
        _confirm_tokens.pop(k, None)
