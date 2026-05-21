# Ollama setup (local)

The AI bridge calls Ollama's HTTP API. Ollama runs on the host, not inside the cluster (keeps the loop fast and avoids dragging GPU/Metal into Minikube).

## Install

```bash
brew install ollama
brew services start ollama
```

## Pull a model

The bridge defaults to `llama3.1:8b`. For a 16 GB MacBook that's a good balance. If you have less RAM, try `llama3.2:3b`. If you have more, `llama3.1:70b-instruct-q4_K_M` punches harder for ops reasoning.

```bash
ollama pull llama3.1:8b
# optional, for tool-calling experiments:
ollama pull qwen2.5:7b
```

## Smoke test

```bash
curl http://localhost:11434/api/chat -d '{
  "model": "llama3.1:8b",
  "stream": false,
  "format": "json",
  "messages": [
    {"role": "system", "content": "Respond with valid JSON."},
    {"role": "user", "content": "say hello as {\"msg\": \"...\"}"}
  ]
}'
```

## Why Ollama over LM Studio for the bridge

Ollama has a stable HTTP API, runs as a background service, and supports JSON-constrained output via `"format": "json"`. LM Studio has a nicer GUI for exploring models but isn't designed to be the target of a service-to-service call. Use LM Studio when you're comparing models by hand; switch the bridge to Ollama once you've picked one.

## Swapping the model

Set env before running the bridge:

```bash
OLLAMA_MODEL=qwen2.5:7b ./ai-bridge/run.sh
```

## When the model outputs bad JSON

It will. Ollama's `format: json` helps but isn't bulletproof. The bridge catches the JSONDecodeError and returns a 500 with the raw model output so you can see what happened. Don't silently retry. Fix the prompt.
