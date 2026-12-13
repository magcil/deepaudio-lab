import asyncio
import time
from collections.abc import AsyncIterator
from datetime import datetime

import redis.asyncio as aioredis
from celery.result import AsyncResult
from fastapi import APIRouter, Depends, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, TypeAdapter
from sqlalchemy.orm import Session

from auth.service import StreamAuth, get_current_user, get_stream_user
from db.session import SessionLocal, get_db
from repositories import run_repository
from schemas.user_info import UserInfo
from services.redis_client import REDIS_URL
from services.task_events import ALL_CHANNELS_PATTERN, channel_for
from worker.app import celery_app

router = APIRouter(prefix="/tasks", tags=["Tasks"])

ACTIVE_STATES = {"PENDING", "STARTED", "PROGRESS"}
DISPLAY_STATES = ACTIVE_STATES | {"FAILURE"}

# ── Stream tuning ──
# Comment line sent when idle so proxies don't drop the connection.
KEEPALIVE_SECONDS = 15
# Rebuild the snapshot at least this often even without events. Catches
# changes that publish nothing, e.g. the reaper failing a run whose worker died.
RESYNC_SECONDS = 30
# After an event, wait briefly and fold any burst of events into one snapshot.
COALESCE_SECONDS = 0.25
# Upper bound on one connection; the client reconnects transparently.
MAX_STREAM_SECONDS = 3600


class ActiveTask(BaseModel):
    task_id: str
    run_id: int
    experiment_name: str
    task_type: str
    created_at: datetime
    state: str
    info: dict | None = None


_task_list = TypeAdapter(list[ActiveTask])


@router.get("/", response_model=list[ActiveTask])
def get_active_tasks(db: Session = Depends(get_db), user: UserInfo = Depends(get_current_user)):
    """Return active and recently failed tasks visible to the authenticated user.

    Queries two sets of runs:
    - Training/evaluation runs created within the last 24 hours.
    - Any run with an active deployment task (no time window).

    Args:
        db (Session): SQLAlchemy database session.
        user (UserInfo): The authenticated user resolved by `get_current_user`.

    Returns:
        list[ActiveTask]: Active or failed tasks with state and progress metadata.
    """
    return _collect_tasks(db, user)


@router.get("/stream")
async def stream_tasks(request: Request, auth: StreamAuth = Depends(get_stream_user)) -> StreamingResponse:
    """Stream the user's task list as Server-Sent Events.

    Sends a `tasks` event with the full list (same shape as `GET /tasks/`)
    immediately, then again whenever one of the user's tasks changes. Workers
    and the API publish change notifications on a per-user Redis channel (see
    services/task_events.py); admins subscribe to every user's channel, matching
    what `GET /tasks/` shows them.

    Events:
        `tasks`:  JSON array of tasks. Only sent when the list actually changed.
        `reauth`: The access token is about to expire. The client should
                  reconnect with a fresh token. The stream ends after this.
        Lines starting with `:` are keep-alive comments and carry no data.

    Args:
        request (Request): Used to detect client disconnects.
        auth (StreamAuth): The authenticated user and token expiry.

    Returns:
        StreamingResponse: A `text/event-stream` response.
    """
    deadline = time.time() + MAX_STREAM_SECONDS
    if auth.expires_at is not None:
        deadline = min(deadline, auth.expires_at)

    return StreamingResponse(
        _event_stream(request, auth.user, deadline),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            # Tell nginx not to buffer this response (belt and braces with the
            # proxy_buffering off already set on the /api/ location).
            "X-Accel-Buffering": "no",
        },
    )


async def _event_stream(request: Request, user: UserInfo, deadline: float) -> AsyncIterator[str]:
    # One Redis client per stream: a subscribed pub/sub connection can't be
    # shared anyway, and it keeps the client bound to the current event loop.
    client = aioredis.Redis.from_url(REDIS_URL)
    pubsub = client.pubsub()
    last_payload: str | None = None
    last_sync = 0.0

    async def snapshot() -> str | None:
        nonlocal last_payload, last_sync
        payload = await run_in_threadpool(_snapshot_json, user)
        last_sync = time.monotonic()
        if payload == last_payload:
            return None
        last_payload = payload
        return f"event: tasks\ndata: {payload}\n\n"

    try:
        if user.is_admin:
            await pubsub.psubscribe(ALL_CHANNELS_PATTERN)
        else:
            await pubsub.subscribe(channel_for(user.sub))
        # Consume the subscribe confirmation so it doesn't wake the loop below.
        await pubsub.get_message(timeout=1.0)

        # Subscribe before the first snapshot so no change can slip in between.
        yield await snapshot() or ""

        while True:
            if await request.is_disconnected():
                return
            remaining = deadline - time.time()
            if remaining <= 0:
                yield "event: reauth\ndata: {}\n\n"
                return

            message = await pubsub.get_message(
                ignore_subscribe_messages=True, timeout=min(KEEPALIVE_SECONDS, remaining)
            )
            if message is not None:
                await asyncio.sleep(COALESCE_SECONDS)
                while await pubsub.get_message(ignore_subscribe_messages=True, timeout=0.0) is not None:
                    pass
                event = await snapshot()
            elif time.monotonic() - last_sync >= RESYNC_SECONDS:
                event = await snapshot()
            else:
                event = None
            yield event or ": keepalive\n\n"
    finally:
        await pubsub.aclose()
        await client.aclose()


def _snapshot_json(user: UserInfo) -> str:
    """Build the user's task list as JSON with a short-lived DB session (runs in a thread)."""
    db = SessionLocal()
    try:
        return _task_list.dump_json(_collect_tasks(db, user)).decode()
    finally:
        db.close()


def _collect_tasks(db: Session, user: UserInfo) -> list[ActiveTask]:
    owner_id = None if user.is_admin else user.sub
    result = []

    # Training / evaluation tasks — 24 h window is sufficient since these are
    # always created and run in the same session.
    for run in run_repository.get_with_task_ids(db, owner_id=owner_id):
        entry = _make_task_entry(run.task_id, run, run.task_type.value)
        if entry:
            result.append(entry)

    # Deployment tasks whose bundle isn't built yet — no time window; deployments
    # can be triggered on runs created days or weeks ago.
    seen_run_ids = {e.run_id for e in result}
    for run in run_repository.get_with_deploy_task_ids(db, owner_id=owner_id):
        entry = _make_task_entry(run.deploy_task_id, run, "deployment")
        if entry and run.id not in seen_run_ids:
            result.append(entry)

    return result


def _make_task_entry(task_id: str | None, run, task_type: str) -> ActiveTask | None:
    if not task_id:
        return None
    ar = AsyncResult(task_id, app=celery_app)
    if ar.state not in DISPLAY_STATES:
        return None
    if isinstance(ar.info, Exception):
        info = {"error": str(ar.info)}
    elif isinstance(ar.info, dict):
        info = ar.info
    else:
        info = None
    return ActiveTask(
        task_id=task_id,
        run_id=run.id,
        experiment_name=run.name,
        task_type=task_type,
        created_at=run.created_at,
        state=ar.state,
        info=info,
    )
