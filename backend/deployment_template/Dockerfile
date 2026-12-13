# ---- builder ----
FROM python:3.12-slim AS builder

WORKDIR /build

RUN apt-get update \
    && apt-get install --yes --no-install-recommends build-essential \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .

# Install CPU-only torch first so pip won't pull CUDA wheels when deepaudio-x
# resolves its dependencies. Versions match the DeepAudio Lab training worker
# (backend/pyproject.toml), so the model runs on the same code it was trained with.
RUN python -m venv /venv \
    && /venv/bin/pip install --no-cache-dir --upgrade pip \
    && /venv/bin/pip install --no-cache-dir \
        torch==2.12.1 torchaudio==2.11.0 torchvision==0.27.1 \
        --index-url https://download.pytorch.org/whl/cpu \
    && /venv/bin/pip install --no-cache-dir -r requirements.txt

# ---- runtime ----
FROM python:3.12-slim AS runtime

# The model's sample rate, segment duration and checkpoint name come from the
# bundle's .env file. Don't set them here: environment variables take precedence
# over .env, so a default here would silently override the model's real settings.
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PATH="/venv/bin:$PATH"

RUN apt-get update \
    && apt-get install --yes --no-install-recommends libsndfile1 \
    && rm -rf /var/lib/apt/lists/*

COPY --from=builder /venv /venv

WORKDIR /app

# Copy bundle contents into a stable package name so relative imports work.
COPY . /app/deployment

EXPOSE 8000

CMD ["/venv/bin/uvicorn", "deployment.main:app", "--host", "0.0.0.0", "--port", "8000"]
