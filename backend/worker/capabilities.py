"""Publish this training worker's devices and model options to Redis.

The API reads them (services/worker_capabilities.py) to fill the training and
evaluation forms, because the API has no PyTorch and can't see the GPU.

Imported by worker/training.py, so only the training worker (the one started
with --include=worker.training,...) publishes. Beat and the maintenance worker
never import this module.

Published once when the worker is ready, then refreshed by a daemon thread on
the job-heartbeat interval with the job-heartbeat TTL. The thread keeps running
while the solo pool is busy with a long training job, and if the worker dies
the key expires and the API reports that no worker is online.
"""

import logging
import threading
import time

from celery.signals import worker_ready

from config.limits import HEARTBEAT_INTERVAL_SECONDS, JOB_HEARTBEAT_TTL_SECONDS
from services import worker_capabilities

logger = logging.getLogger(__name__)


def detect_capabilities() -> dict:
    """Ask torch and deepaudiox what this worker can run."""
    import torch
    from deepaudiox import AVAILABLE_BACKBONES, AVAILABLE_POOLING
    from deepaudiox.schemas.types import DeviceName

    # is_available()/device_count() query the driver without creating a CUDA
    # context, so this is safe to run in the worker's main process.
    cuda_available = torch.cuda.is_available()
    return {
        "backbones": list(AVAILABLE_BACKBONES),
        "pooling_methods": list(AVAILABLE_POOLING),
        "devices": list(DeviceName.__args__),
        "cuda_available": cuda_available,
        "mps_available": torch.backends.mps.is_available(),
        "gpu_indexes": list(range(torch.cuda.device_count())) if cuda_available else [],
        "torch_version": torch.__version__,
    }


@worker_ready.connect
def start_publishing(**_kwargs) -> None:
    capabilities = detect_capabilities()
    logger.info("Worker capabilities: %s", capabilities)

    def _loop() -> None:
        while True:
            try:
                worker_capabilities.publish(capabilities, ttl_seconds=JOB_HEARTBEAT_TTL_SECONDS)
            except Exception:
                # A transient Redis outage must not kill the worker; retry next tick.
                logger.warning("Could not publish worker capabilities", exc_info=True)
            time.sleep(HEARTBEAT_INTERVAL_SECONDS)

    threading.Thread(target=_loop, name="publish-capabilities", daemon=True).start()
