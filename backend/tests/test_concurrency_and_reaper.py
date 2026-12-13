"""Admission control uses worker heartbeats; the reaper reconciles dead jobs and old data."""

from datetime import UTC, datetime, timedelta

import pytest
from conftest import EvaluationStatus, TrainingStatus

from exceptions.exceptions import UserJobLimitError
from models.dataset import Dataset
from models.run import Run
from services import concurrency_service, heartbeat, reaper_service


def test_running_job_with_live_heartbeat_counts_towards_the_cap(db, factory):
    run = factory.run("alice", training_status=TrainingStatus.progress)
    heartbeat.beat(run.id)

    with pytest.raises(UserJobLimitError):
        concurrency_service.check_can_start_training(db, "alice")


def test_running_job_whose_worker_died_does_not_count(db, factory):
    factory.run("alice", training_status=TrainingStatus.progress)  # no heartbeat key

    concurrency_service.check_can_start_training(db, "alice")  # does not raise


def test_heartbeat_context_beats_while_running_and_clears_after(factory):
    run_id = factory.run("alice").id

    with heartbeat.heartbeat(run_id):
        assert heartbeat.alive_run_ids([run_id]) == {run_id}

    assert heartbeat.alive_run_ids([run_id]) == set()


def test_reaper_fails_runs_whose_worker_died(db, factory):
    dead_training = factory.run("alice", training_status=TrainingStatus.progress).id
    dead_eval = factory.run("alice", evaluation_status=EvaluationStatus.progress).id
    alive = factory.run("alice", training_status=TrainingStatus.progress).id
    heartbeat.beat(alive)

    assert reaper_service.reap_stale_runs(db) == 2

    db.expire_all()
    assert db.get(Run, dead_training).training_status == TrainingStatus.failure
    assert db.get(Run, dead_eval).evaluation_status == EvaluationStatus.failure
    assert db.get(Run, alive).training_status == TrainingStatus.progress


def test_dataset_retention_is_off_by_default(db, factory):
    factory.dataset("alice", created_at=datetime.now(UTC) - timedelta(days=365))

    assert reaper_service.reap_old_datasets(db) == 0
    assert db.query(Dataset).count() == 1


def test_retention_deletes_only_old_datasets_not_in_use(db, factory, monkeypatch, deleted_prefixes):
    monkeypatch.setattr(reaper_service, "DATASET_RETENTION_ENABLED", True)
    monkeypatch.setattr(reaper_service, "DATASET_RETENTION_SECONDS", 3600)
    old = datetime.now(UTC) - timedelta(days=2)
    stale = factory.dataset("alice", name="stale", created_at=old)
    in_use = factory.dataset("alice", name="in-use", created_at=old)
    factory.dataset("alice", name="recent")
    factory.run("alice", training_status=TrainingStatus.pending, dataset_id=in_use.id)
    stale_id, stale_prefix = stale.id, stale.s3_prefix

    assert reaper_service.reap_old_datasets(db) == 1

    db.expire_all()
    assert {d.name for d in db.query(Dataset)} == {"in-use", "recent"}
    assert db.get(Dataset, stale_id) is None
    assert deleted_prefixes == [("raw-audios", stale_prefix)]
