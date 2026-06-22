# Specto trainer sidecar. Default image = fallback tier (CPU, no torch) — small and
# scale-to-zero friendly (Modal / Cloud Run / Fly). For the PatchCore tier, build
# with --build-arg TIER=anomalib (Python >=3.10 base already satisfies anomalib).
FROM python:3.11-slim

ARG TIER=fallback
WORKDIR /app

COPY requirements.txt requirements-torch.txt requirements-anomalib.txt ./
RUN pip install --no-cache-dir -r requirements.txt && \
    if [ "$TIER" = "torch" ]; then pip install --no-cache-dir -r requirements-torch.txt; fi && \
    if [ "$TIER" = "anomalib" ]; then pip install --no-cache-dir -r requirements-torch.txt -r requirements-anomalib.txt; fi

COPY . .

ENV SPECTO_MODELS_DIR=/data/models
EXPOSE 8000
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8000"]
