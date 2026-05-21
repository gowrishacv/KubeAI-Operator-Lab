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
from pathlib import Path

import httpx
from fastapi import FastAPI, Header, HTTPException, Response
from pydantic import BaseModel, Field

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

    messages = build_messages(req.input)
    try:
        raw = await _call_llm(messages)
    except httpx.HTTPError as e:
        _metrics["llm_errors"] += 1
        raise HTTPException(status_code=502, detail=f"llm call failed: {e}")

    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        _metrics["llm_errors"] += 1
        raise HTTPException(status_code=500, detail=f"model returned non-JSON: {raw[:400]!r}")

    command = (parsed.get("command") or "").strip()
    explanation = parsed.get("explanation") or ""
    confidence = float(parsed.get("confidence") or 0.0)

    if not command:
        _metrics["suggest_denied"] += 1
        return SuggestOut(
            allowed=False, command="",
            reasons=["model declined: " + explanation[:300]],
            explanation=explanation, confidence=confidence,
            prompt_version=PROMPT_VERSION,
        )

    decision = guardrail.check(command)
    if decision.allowed:
        _metrics["suggest_allowed"] += 1
    else:
        _metrics["suggest_denied"] += 1
    return SuggestOut(
        allowed=decision.allowed, command=command,
        reasons=decision.reasons, explanation=explanation, confidence=confidence,
        prompt_version=PROMPT_VERSION,
    )


@app.post("/confirm", response_model=ConfirmOut)
async def confirm(req: ConfirmIn, x_kubeai_token: str | None = Header(None)):
    _check_auth(x_kubeai_token)
    _metrics["confirm_total"] += 1

    stripped = " ".join(t for t in req.command.split() if not t.startswith("--dry-run"))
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

    _gc_tokens()
    entry = _confirm_tokens.pop(req.confirmation_token, None)
    if entry is None:
        raise HTTPException(status_code=403, detail="invalid or expired confirmation token")

    expected_command, _ = entry
    if req.command.strip() != expected_command.strip():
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
        raise HTTPException(status_code=403, detail=f"guardrail denied at exec: {blockers}")

    argv = shlex.split(expected_command)

    start = time.time()
    try:
        proc = await asyncio.create_subprocess_exec(
            *argv,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        stdout, stderr = await asyncio.wait_for(proc.communicate(), timeout=30.0)
        exit_code = proc.returncode or 0
    except asyncio.TimeoutError:
        proc.kill()
        _metrics["execute_error"] += 1
        raise HTTPException(status_code=504, detail="kubectl timed out")
    except FileNotFoundError:
        _metrics["execute_error"] += 1
        raise HTTPException(status_code=500, detail="kubectl not found in bridge image")

    duration_ms = int((time.time() - start) * 1000)
    if exit_code == 0:
        _metrics["execute_success"] += 1
    else:
        _metrics["execute_error"] += 1

    return ExecuteOut(
        exit_code=exit_code,
        stdout=stdout.decode(errors="replace"),
        stderr=stderr.decode(errors="replace"),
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
        "format": "json",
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
