"""The activity list (GET /tasks/) and its live stream (GET /tasks/stream)."""

import json
import threading
import time
from datetime import UTC, datetime, timedelta

from conftest import TaskType, TrainingStatus, auth_header

from services.task_events import publish_task_event
from worker.app import celery_app

ADMIN = ("regular", "admin")


def set_state(task_id: str, state: str, meta=None) -> None:
    """Record a Celery task state the way a worker would."""
    celery_app.backend.store_result(task_id, meta, state)


def list_tasks(client, user="alice", roles=("regular",)):
    response = client.get("/tasks/", headers=auth_header(user, roles=roles))
    assert response.status_code == 200
    return response.json()


def test_lists_running_queued_and_failed_tasks(client, factory):
    factory.run("alice", name="running", task_id="t-run")
    factory.run("alice", name="queued", task_id="t-queued")  # no state stored -> PENDING
    factory.run("alice", name="failed", task_id="t-failed")
    factory.run("alice", name="done", task_id="t-done")
    set_state("t-run", "PROGRESS", {"epoch": 3, "total_epochs": 10, "progress": 30.0})
    set_state("t-failed", "FAILURE", RuntimeError("CUDA out of memory"))
    set_state("t-done", "SUCCESS", {"status": "done"})

    tasks = {t["experiment_name"]: t for t in list_tasks(client)}

    assert set(tasks) == {"running", "queued", "failed"}  # finished tasks drop out
    assert tasks["running"]["state"] == "PROGRESS"
    assert tasks["running"]["info"]["epoch"] == 3
    assert tasks["queued"]["state"] == "PENDING"
    assert tasks["failed"]["info"] == {"error": "CUDA out of memory"}


def test_users_only_see_their_own_tasks_admins_see_all(client, factory):
    factory.run("alice", name="alice-job", task_id="t-a")
    factory.run("bob", name="bob-job", task_id="t-b")

    assert [t["experiment_name"] for t in list_tasks(client, "alice")] == ["alice-job"]
    assert {t["experiment_name"] for t in list_tasks(client, "root", ADMIN)} == {"alice-job", "bob-job"}


def test_task_type_values_match_the_frontend_contract(client, factory):
    factory.run("alice", name="train", task_id="t-1")
    factory.run("alice", name="eval", task_id="t-2", task_type=TaskType.train_evaluation)
    factory.run("alice", name="deploy", deploy_task_id="t-3", training_status=TrainingStatus.success)

    types = {t["experiment_name"]: t["task_type"] for t in list_tasks(client)}

    assert types == {"train": "train", "eval": "evaluation", "deploy": "deployment"}


def test_training_tasks_older_than_24h_are_not_listed(client, factory):
    factory.run("alice", name="old", task_id="t-old", created_at=datetime.now(UTC) - timedelta(hours=25))

    assert list_tasks(client) == []


def test_deployment_tasks_are_listed_regardless_of_run_age(client, factory):
    factory.run("alice", name="old-run", deploy_task_id="t-deploy", created_at=datetime.now(UTC) - timedelta(days=30))
    set_state("t-deploy", "PROGRESS", {"step": "Packaging", "progress": 60})

    [task] = list_tasks(client)

    assert (task["task_type"], task["info"]["step"]) == ("deployment", "Packaging")


def test_finished_bundles_are_not_listed_after_their_task_result_expires(client, factory):
    # Celery drops results after 24 h and then reports the task as PENDING, so
    # the bundle in storage (not the task state) must decide that it is done.
    factory.run("alice", name="built", deploy_task_id="t-expired", deploy_artifact_key="run_1/x/bundle.zip")
    factory.run("alice", name="queued", deploy_task_id="t-queued")

    assert [(t["experiment_name"], t["state"]) for t in list_tasks(client)] == [("queued", "PENDING")]


# ── Live stream ────────────────────────────────────────────────────────────────


def parse_sse(body: str) -> list[tuple[str, str]]:
    """Return (event, data) pairs, ignoring keep-alive comments."""
    events = []
    for block in body.replace("\r", "").split("\n\n"):
        lines = [line for line in block.split("\n") if line and not line.startswith(":")]
        if not lines:
            continue
        event = next((line[6:].strip() for line in lines if line.startswith("event:")), "message")
        data = "\n".join(line[5:].lstrip() for line in lines if line.startswith("data:"))
        events.append((event, data))
    return events


def stream(client, user, roles=("regular",), expires_in=3, during=None):
    """Open the stream with a short-lived token; it ends with `reauth` when the token expires."""
    if during:
        threading.Thread(target=during, daemon=True).start()
    response = client.get("/tasks/stream", headers=auth_header(user, roles=roles, expires_in=expires_in))
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/event-stream")
    assert response.headers["x-accel-buffering"] == "no"
    return parse_sse(response.text)


def epochs(events):
    return [[t["info"]["epoch"] for t in json.loads(data)] for name, data in events if name == "tasks"]


def test_stream_sends_snapshot_pushes_changes_and_ends_with_reauth(client, factory):
    run_id = factory.run("alice", task_id="t-1").id
    factory.run("bob", task_id="t-bob")
    set_state("t-1", "PROGRESS", {"epoch": 1})
    set_state("t-bob", "PROGRESS", {"epoch": 1})

    def worker_progress():
        time.sleep(0.5)
        set_state("t-1", "PROGRESS", {"epoch": 2})
        publish_task_event("alice", run_id, "progress")
        time.sleep(0.5)
        set_state("t-bob", "PROGRESS", {"epoch": 2})
        publish_task_event("bob", None, "progress")  # another user's channel: ignored
        time.sleep(0.4)
        publish_task_event("alice", run_id, "progress")  # nothing changed: no new snapshot

    events = stream(client, "alice", during=worker_progress)

    assert epochs(events) == [[1], [2]]
    assert events[-1][0] == "reauth"


def test_admin_stream_receives_every_users_changes(client, factory):
    factory.run("bob", task_id="t-bob")
    set_state("t-bob", "PROGRESS", {"epoch": 1})

    def worker_progress():
        time.sleep(0.5)
        set_state("t-bob", "PROGRESS", {"epoch": 5})
        publish_task_event("bob", None, "progress")

    events = stream(client, "root", roles=ADMIN, during=worker_progress)

    assert epochs(events) == [[1], [5]]


def test_stream_requires_a_valid_token(client):
    assert client.get("/tasks/stream").status_code == 401
    assert client.get("/tasks/stream", headers=auth_header("alice", expires_in=-5)).status_code == 401
