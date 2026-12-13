"""Starting evaluation jobs."""

from conftest import EvaluationStatus, TaskType, TrainingStatus, auth_header

from models.run import Run


def evaluate(client, run_id, user="alice", **overrides):
    body = {"trainRunId": run_id, "testSet": "test", "batchSize": 16, "workers": 2, "device": "cpu", "gpuIndex": None}
    body.update(overrides)
    return client.post("/evaluate/", json=body, headers=auth_header(user))


def test_start_evaluation_marks_run_and_dispatches(client, factory, db, sent_tasks):
    run = factory.run("alice")

    response = evaluate(client, run.id)

    assert response.status_code == 202
    db.expire_all()
    run = db.get(Run, run.id)
    assert run.task_type == TaskType.train_evaluation
    assert run.evaluation_status == EvaluationStatus.pending
    assert run.experiment_params.path_to_test == "test"
    assert run.task_id == response.json()["task_id"]

    [task] = sent_tasks
    assert task.name == "worker.evaluation.run_evaluation"
    run_id, exp_params, owner = task.args
    assert (run_id, owner) == (run.id, "alice")
    assert exp_params["path_to_test"] == "test"
    assert exp_params["batch_size"] == 16


def test_cannot_evaluate_another_users_run(client, factory, sent_tasks):
    run = factory.run("bob")

    assert evaluate(client, run.id).status_code == 422
    assert sent_tasks == []


def test_cannot_evaluate_twice(client, factory):
    run = factory.run("alice", has_evaluation=True)

    assert evaluate(client, run.id).status_code == 409


def test_batch_size_above_limit_is_rejected(client, factory, sent_tasks):
    run = factory.run("alice")

    assert evaluate(client, run.id, batchSize=129).status_code == 422
    assert sent_tasks == []


def test_second_concurrent_evaluation_for_a_user_is_rejected(client, factory):
    first = factory.run("alice")
    second = factory.run("alice")
    assert evaluate(client, first.id).status_code == 202

    assert evaluate(client, second.id).status_code == 429


def test_overall_job_cap_counts_trainings_too(client, factory):
    # No evaluations running (per-type cap is free), but two queued trainings
    # already fill MAX_USER_JOBS=2, so the evaluation is rejected.
    factory.run("alice", training_status=TrainingStatus.pending)
    factory.run("alice", training_status=TrainingStatus.pending)
    run = factory.run("alice")

    response = evaluate(client, run.id)

    assert response.status_code == 429
    assert "job" in response.json()["detail"]
