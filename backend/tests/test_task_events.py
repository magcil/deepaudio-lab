"""Publishing task-change notifications (API, worker progress, Celery hooks)."""

import json
import time

import pytest
from celery.app.trace import build_tracer
from celery.result import AsyncResult
from celery.signals import task_postrun

import services.task_events as task_events
from services.redis_client import redis_client
from worker.app import celery_app


@pytest.fixture
def events():
    """Subscribe to every user's task channel and return a function that drains it."""
    pubsub = redis_client.pubsub()
    pubsub.psubscribe(task_events.ALL_CHANNELS_PATTERN)
    pubsub.get_message(timeout=1)  # subscribe confirmation

    def drain():
        time.sleep(0.1)
        received = []
        while (message := pubsub.get_message(timeout=0.2)) is not None:
            if message["type"] == "pmessage":
                received.append((message["channel"].decode(), json.loads(message["data"])))
        return received

    yield drain
    pubsub.close()


def test_publish_goes_to_the_owners_channel(events):
    task_events.publish_task_event("alice", 7, "queued")

    assert events() == [("task-events:alice", {"run_id": 7, "kind": "queued"})]


def test_publish_without_owner_is_a_no_op(events):
    task_events.publish_task_event(None, 7)

    assert events() == []


def test_publish_failures_never_raise(monkeypatch):
    def broken(*_args, **_kwargs):
        raise ConnectionError("redis down")

    monkeypatch.setattr(task_events.redis_client, "publish", broken)

    task_events.publish_task_event("alice", 1)  # must not raise


def test_progress_publisher_is_throttled(events):
    notify = task_events.throttled_publisher("alice", 1, min_interval=0.3)

    for _ in range(10):
        notify()
    time.sleep(0.35)
    notify()

    assert len(events()) == 2


# ── Celery signal hooks (worker/signals.py) ──────────────────────────────────

state_seen_at_start: dict[str, str] = {}


@celery_app.task(bind=True, name="tests.owned_task")
def owned_task(self, run_id: int, user_id: str):
    state_seen_at_start[self.request.id] = AsyncResult(self.request.id, app=celery_app).state
    return "ok"


@celery_app.task(bind=True, name="tests.failing_task")
def failing_task(self, run_id: int, user_id: str):
    raise RuntimeError("boom")


@celery_app.task(name="tests.unowned_task")
def unowned_task(x: int):
    return x


@pytest.fixture
def eager_results(monkeypatch):
    monkeypatch.setattr(celery_app.conf, "task_store_eager_result", True)


def test_task_start_and_finish_are_published(events, eager_results):
    owned_task.apply(args=[42, "alice"], task_id="t-owned")

    assert events() == [
        ("task-events:alice", {"run_id": 42, "kind": "started"}),
        ("task-events:alice", {"run_id": 42, "kind": "finished"}),
    ]


def test_started_state_is_recorded_before_the_start_event(eager_results):
    owned_task.apply(args=[1, "alice"], task_id="t-started")

    assert state_seen_at_start["t-started"] == "STARTED"


def test_failure_is_stored_before_the_finished_event(events):
    # Eager .apply() never stores errors, so trace the task the way a real worker does.
    seen_at_finish = {}

    def record(sender=None, task_id=None, **_):
        seen_at_finish["state"] = AsyncResult(task_id, app=celery_app).state

    task_postrun.connect(record, weak=False)  # runs after the app's own hook
    try:
        tracer = build_tracer(failing_task.name, failing_task, eager=False, propagate=False, app=celery_app)
        tracer("t-failing", [], {"run_id": 7, "user_id": "bob"}, {"id": "t-failing"})
    finally:
        task_postrun.disconnect(record)

    assert [e[1]["kind"] for e in events()] == ["started", "finished"]
    assert seen_at_finish["state"] == "FAILURE"


def test_tasks_without_an_owner_publish_nothing(events, eager_results):
    unowned_task.apply(args=[1])

    assert events() == []
