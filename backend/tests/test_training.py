"""Starting training jobs: validation, dispatch and admission control."""

import json

import pytest
from conftest import TrainingStatus, auth_header

from models.run import Run
from services.redis_client import redis_client
from services.task_events import channel_for


def payload(dataset_id: int, **overrides) -> dict:
    """A training request shaped like the frontend sends it (camelCase)."""
    body = {
        "experimentName": "exp-1",
        "description": "test run",
        "datasetId": dataset_id,
        "trainingSet": "train",
        "validationSet": None,
        "samplingRate": 16000,
        "segmentDuration": 2.0,
        "backbone": "beats",
        "pooling": "gap",
        "pretrained": True,
        "freezeBackbone": False,
        "checkpoint": "model",
        "epochs": 10,
        "patience": 3,
        "learningRate": 0.001,
        "workers": 2,
        "batchSize": 16,
        "device": "cpu",
        "gpuIndex": None,
    }
    body.update(overrides)
    return body


def start(client, body, user="alice"):
    return client.post("/train/", json=body, headers=auth_header(user))


def test_start_training_registers_run_and_dispatches(client, factory, db, sent_tasks, class_mapping, capabilities):
    ds = factory.dataset("alice")
    events = redis_client.pubsub()
    events.subscribe(channel_for("alice"))
    events.get_message(timeout=1)

    response = start(client, payload(ds.id))

    assert response.status_code == 202
    run = db.query(Run).filter_by(name="exp-1").one()
    assert run.created_by == "alice"
    assert run.training_status == TrainingStatus.pending
    assert run.task_id == response.json()["task_id"]
    assert run.experiment_params.class_mapping == class_mapping
    assert run.experiment_params.dataset_name == ds.name

    [task] = sent_tasks
    assert task.name == "worker.training.run_training"
    assert task.args[2:] == [run.id, "alice"]

    message = events.get_message(timeout=1)
    assert json.loads(message["data"]) == {"run_id": run.id, "kind": "queued"}


def test_null_pooling_defaults_to_gap(client, factory, db, capabilities):
    ds = factory.dataset("alice")

    assert start(client, payload(ds.id, pooling=None)).status_code == 202
    assert db.query(Run).one().experiment_params.pooling == "gap"


def test_gpu_device_is_normalised_to_cuda(client, factory, db, capabilities):
    ds = factory.dataset("alice")

    assert start(client, payload(ds.id, device="gpu", gpuIndex=0)).status_code == 202
    params = db.query(Run).one().experiment_params
    assert (params.device, params.gpu_index) == ("cuda", 0)


@pytest.mark.parametrize(
    "field, value",
    [("backbone", "resnet9000"), ("pooling", "max"), ("device", "tpu")],
)
def test_options_not_offered_by_the_worker_are_rejected(client, factory, capabilities, sent_tasks, field, value):
    ds = factory.dataset("alice")

    response = start(client, payload(ds.id, **{field: value}))

    assert response.status_code == 422
    assert sent_tasks == []


@pytest.mark.parametrize(
    "field, value",
    [("epochs", 81), ("batchSize", 129), ("workers", 9), ("segmentDuration", 5.5)],
)
def test_hyperparameters_above_limits_are_rejected(client, factory, sent_tasks, field, value):
    ds = factory.dataset("alice")

    response = start(client, payload(ds.id, **{field: value}))

    assert response.status_code == 422
    assert "exceed limits" in response.json()["detail"]
    assert sent_tasks == []


def test_unknown_dataset_is_not_found(client):
    assert start(client, payload(999)).status_code == 404


def test_duplicate_experiment_name_is_rejected(client, factory):
    ds = factory.dataset("alice")
    factory.run("alice", name="exp-1", training_status=TrainingStatus.failure)

    assert start(client, payload(ds.id)).status_code == 409


@pytest.mark.parametrize("segment_duration", ["omitted", None])
def test_segment_duration_is_optional(client, factory, db, segment_duration):
    ds = factory.dataset("alice")
    body = payload(ds.id)
    if segment_duration == "omitted":
        del body["segmentDuration"]
    else:
        body["segmentDuration"] = None

    assert start(client, body).status_code == 202
    assert db.query(Run).one().experiment_params.segment_duration is None  # full-length clips


def test_any_signed_in_user_can_train_without_roles(client, factory, sent_tasks):
    ds = factory.dataset("alice")

    response = client.post("/train/", json=payload(ds.id), headers=auth_header("alice", resource_access={}))

    assert response.status_code == 202
    assert len(sent_tasks) == 1


def test_cannot_train_on_another_users_dataset(client, factory, sent_tasks):
    ds = factory.dataset("bob")

    assert start(client, payload(ds.id)).status_code == 404
    assert sent_tasks == []


def test_admins_also_train_only_on_their_own_datasets(client, factory, sent_tasks):
    ds = factory.dataset("bob")

    response = client.post("/train/", json=payload(ds.id), headers=auth_header("root", roles=("admin",)))

    assert response.status_code == 404
    assert sent_tasks == []


# ── Admission control (MAX_USER_TRAININGS=1, MAX_SYSTEM_TRAININGS=2 in tests) ──


def test_second_concurrent_training_for_a_user_is_rejected(client, factory, sent_tasks):
    ds = factory.dataset("alice")
    assert start(client, payload(ds.id, experimentName="first")).status_code == 202

    response = start(client, payload(ds.id, experimentName="second"))

    assert response.status_code == 429
    assert len(sent_tasks) == 1


def test_system_wide_training_cap_is_enforced(client, factory):
    factory.run("bob", training_status=TrainingStatus.pending)
    factory.run("carol", training_status=TrainingStatus.pending)
    ds = factory.dataset("alice")

    assert start(client, payload(ds.id)).status_code == 503


def test_finished_trainings_do_not_count_towards_the_cap(client, factory):
    factory.run("alice", training_status=TrainingStatus.success)
    factory.run("alice", training_status=TrainingStatus.failure)
    ds = factory.dataset("alice")

    assert start(client, payload(ds.id)).status_code == 202


# ── Options and limits ─────────────────────────────────────────────────────────


def test_options_require_an_online_worker(client):
    response = client.get("/train/options", headers=auth_header("alice"))

    assert response.status_code == 503


def test_options_come_from_the_worker(client, capabilities):
    body = client.get("/train/options", headers=auth_header("alice")).json()

    assert body == {
        "backbones": ["beats", "passt"],
        "poolingMethods": ["gap", "simpool"],
        "gpuIndexes": [0],
        "cudaAvailable": True,
        "mpsAvailable": False,
    }


def test_limits_reflect_configuration(client):
    body = client.get("/train/limits", headers=auth_header("alice")).json()

    assert body == {"max_segment_duration": 5.0, "max_epochs": 80, "max_batch_size": 128, "max_num_workers": 8}
