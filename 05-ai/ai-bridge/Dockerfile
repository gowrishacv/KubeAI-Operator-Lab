# Build from the REPO ROOT so COPY can reach both ai-bridge/ and 07-guardrails/.
#   cd <repo-root>
#   docker build -f 05-ai/ai-bridge/Dockerfile -t kubeai-bridge:0.2.0 .
#
# (Dockerfile-repo-root in this folder is an older duplicate kept around for
# filesystem reasons. This file is the canonical one.)
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PATH="/usr/local/bin:${PATH}"

ARG KUBECTL_VERSION=v1.29.10
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates \
    && curl -fsSLo /usr/local/bin/kubectl "https://dl.k8s.io/release/${KUBECTL_VERSION}/bin/linux/amd64/kubectl" \
    && chmod +x /usr/local/bin/kubectl \
    && apt-get purge -y curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY 05-ai/ai-bridge/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY 05-ai/ai-bridge/ /app/
COPY 07-guardrails/ /opt/kubeai/guardrails/

USER 1000:1000
EXPOSE 8088
CMD ["uvicorn", "server:app", "--host", "0.0.0.0", "--port", "8088"]
