# ---- builder ----
FROM python:3.12-slim AS builder

WORKDIR /build

RUN apt-get update \
    && apt-get install --yes --no-install-recommends build-essential \
    && rm -rf /var/lib/apt/lists/*

COPY --from=ghcr.io/astral-sh/uv:latest /uv /usr/local/bin/uv

COPY pyproject.toml uv.lock ./

# ML_EXTRA controls whether the heavy ML stack (deepaudio-x → torch/librosa) is
# installed. Only the training worker needs it; the API, maintenance worker and
# beat build lean with ML_EXTRA="".
ARG ML_EXTRA="--extra ml"

# Which torch build goes with the ML stack (ignored for lean builds):
#   cpu    — CPU-only wheels (~200 MB of torch)
#   cu126  — CUDA 12.6 wheels for NVIDIA GPUs (set by deploy/docker-compose.gpu.yml)
# Must match an extra in pyproject.toml.
ARG TORCH_VARIANT="cpu"

# Export locked deps via uv then install with pip for reproducible builds. The
# lock pins torch/torchvision/torchaudio to "+cpu" or "+cu126" wheels, but uv
# export doesn't embed the index URL, so pip needs the matching PyTorch index
# to locate them.
RUN python -m venv /venv \
    && /venv/bin/pip install --no-cache-dir --upgrade pip \
    && uv export --frozen --no-dev --no-hashes ${ML_EXTRA} ${ML_EXTRA:+--extra ${TORCH_VARIANT}} \
        -o /tmp/requirements.txt \
    && /venv/bin/pip install --no-cache-dir -r /tmp/requirements.txt \
        --extra-index-url https://download.pytorch.org/whl/${TORCH_VARIANT}

# ---- runtime ----
FROM python:3.12-slim AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PATH="/venv/bin:$PATH"

# libsndfile1 is only needed for audio decoding (librosa), i.e. the ML image.
# Lean builds pass RUNTIME_LIBS="" to skip it.
ARG RUNTIME_LIBS="libsndfile1"
RUN apt-get update \
    && if [ -n "$RUNTIME_LIBS" ]; then apt-get install --yes --no-install-recommends $RUNTIME_LIBS; fi \
    && rm -rf /var/lib/apt/lists/*

COPY --from=builder /venv /venv

WORKDIR /app

COPY . .

EXPOSE 8000

CMD ["/venv/bin/uvicorn", "api:app", "--host", "0.0.0.0", "--port", "8000"]
