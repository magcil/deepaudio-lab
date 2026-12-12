"""Push notifications for task progress: Redis pub/sub → Server-Sent Events.

Whenever a task's state changes (queued, started, progress, finished) a small
"something changed" message is published on the owner's channel. The SSE
endpoint (`GET /tasks/stream`) subscribes to that channel and, on each message,
sends the client a fresh snapshot of its tasks. The message is only a nudge;
the snapshot is always rebuilt from the database and the Celery result
backend, so a lost or duplicated message can never leave a client with wrong
state.

Publishing is best effort: failures are logged and swallowed so that a Redis
hiccup can never fail a training job or an API request.
"""

import json
import logging
import time
from collections.abc import Callable

from services.redis_client import redis_client

logger = logging.getLogger(__name__)

CHANNEL_PREFIX = "task-events:"
# Pattern matching every user's channel (used for admins, who see all tasks).
ALL_CHANNELS_PATTERN = f"{CHANNEL_PREFIX}*"


def channel_for(user_id: str) -> str:
    """Return the pub/sub channel carrying task events for one user.

    Args:
        user_id (str): Keycloak `sub` of the task owner.

    Returns:
        str: The Redis channel name.
    """
    return f"{CHANNEL_PREFIX}{user_id}"


def publish_task_event(user_id: str | None, run_id: int | None = None, kind: str = "update") -> None:
    """Notify the owner's subscribers that one of their tasks changed.

    Args:
        user_id (str | None): Keycloak `sub` of the task owner. No-op when None.
        run_id (int | None): Run the task belongs to (informational only).
        kind (str): Short label for logs/debugging, e.g. "queued", "progress".
    """
    if not user_id:
        return
    try:
        redis_client.publish(channel_for(user_id), json.dumps({"run_id": run_id, "kind": kind}))
    except Exception:
        logger.warning("Could not publish task event for run %s", run_id, exc_info=True)


def throttled_publisher(user_id: str, run_id: int, min_interval: float = 0.5) -> Callable[[], None]:
    """Build a progress notifier that publishes at most once per `min_interval` seconds.

    Evaluation reports progress after every batch, which can be many times per
    second. Dropped intermediate nudges are harmless: the next nudge (or the
    final one sent when the task finishes) carries a full fresh snapshot.

    Args:
        user_id (str): Keycloak `sub` of the task owner.
        run_id (int): Run the task belongs to.
        min_interval (float): Minimum seconds between two published events.

    Returns:
        Callable[[], None]: Call after each `update_state` to notify subscribers.
    """
    last = 0.0

    def notify() -> None:
        nonlocal last
        now = time.monotonic()
        if now - last >= min_interval:
            last = now
            publish_task_event(user_id, run_id, "progress")

    return notify
