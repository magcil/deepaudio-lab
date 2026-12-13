"""What the training worker can run, shared with the API through Redis.

The API image has no PyTorch or deepaudiox, and the GPU is attached to the
worker container anyway, so the API cannot detect devices or list model options
itself. The training worker publishes them instead (worker/capabilities.py):
when it starts and then on a timer, as one JSON value with a TTL. If the key is
missing, no training worker has been alive within the TTL.

Published shape::

    {
        "backbones": ["beats", ...],        # deepaudiox AVAILABLE_BACKBONES
        "pooling_methods": ["gap", ...],    # deepaudiox AVAILABLE_POOLING
        "devices": ["cuda", "mps", "cpu"],  # deepaudiox DeviceName
        "cuda_available": true,
        "mps_available": false,
        "gpu_indexes": [0, 1],
        "torch_version": "2.12.1+cu126"
    }

With several training workers the last writer wins, so they should run on
identical hardware.

This module must stay free of torch/deepaudiox imports: the API, beat and
maintenance worker import it.
"""

import json

from exceptions.exceptions import WorkerUnavailableError
from services.redis_client import redis_client

KEY = "worker:capabilities"


def publish(capabilities: dict, ttl_seconds: int) -> None:
    """Write (or refresh) the worker's capabilities with a fresh TTL."""
    redis_client.set(KEY, json.dumps(capabilities), ex=ttl_seconds)


def get() -> dict | None:
    """Return the published capabilities, or None if no worker is online."""
    raw = redis_client.get(KEY)
    return json.loads(raw) if raw else None


def require() -> dict:
    """Return the published capabilities.

    Raises:
        WorkerUnavailableError: If no training worker is online (→ 503).
    """
    capabilities = get()
    if capabilities is None:
        raise WorkerUnavailableError()
    return capabilities


def check_choice(value: str, options_key: str, label: str) -> str:
    """Validate a user-chosen backbone/pooling/device against what the worker offers.

    If no worker is online the value is accepted: the job is queued and
    validated again when a worker picks it up (the worker runs the same
    schemas, and deepaudiox itself rejects unknown names). This keeps
    submissions working while the worker restarts.

    Args:
        value: The submitted value.
        options_key: Key in the capabilities dict (e.g. ``"backbones"``).
        label: Name used in the error message (e.g. ``"backbone"``).

    Raises:
        ValueError: If a worker is online and the value is not one of its options.

    Returns:
        str: The value, unchanged.
    """
    capabilities = get()
    if capabilities is None:
        return value
    allowed = capabilities.get(options_key) or []
    if value not in allowed:
        raise ValueError(f"Invalid {label} '{value}'. Must be one of: {sorted(allowed)}")
    return value
