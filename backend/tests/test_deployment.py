"""Bundle creation rules and download access."""

from conftest import TrainingStatus, auth_header

from models.run import Run


def deploy(client, run_id, user="alice", name="bundle-v1"):
    return client.post(f"/runs/{run_id}/deploy", json={"name": name}, headers=auth_header(user))


def test_deploying_a_trained_run_dispatches_a_task(client, factory, db, sent_tasks):
    run = factory.run("alice")

    response = deploy(client, run.id)

    assert response.status_code == 202
    [task] = sent_tasks
    assert task.name == "worker.deployment.run_deployment"
    assert task.args == [run.id, "alice", "bundle-v1"]
    db.expire_all()
    assert db.get(Run, run.id).deploy_task_id == response.json()["task_id"]


def test_each_run_can_only_be_deployed_once(client, factory):
    run = factory.run("alice")
    assert deploy(client, run.id).status_code == 202

    second = deploy(client, run.id)

    assert second.status_code == 409
    assert "already in progress or completed" in second.json()["detail"]


def test_run_with_existing_bundle_cannot_be_redeployed(client, factory):
    run = factory.run("alice", deploy_artifact_key="run_1/bundle.zip")

    assert deploy(client, run.id).status_code == 409


def test_untrained_run_cannot_be_deployed(client, factory, sent_tasks):
    for status in (TrainingStatus.pending, TrainingStatus.progress, TrainingStatus.failure):
        run = factory.run("alice", training_status=status)
        assert deploy(client, run.id).status_code == 409
    assert sent_tasks == []


def test_cannot_deploy_another_users_run(client, factory, sent_tasks):
    run = factory.run("bob")

    assert deploy(client, run.id, user="alice").status_code == 404
    assert sent_tasks == []


def test_bundle_name_is_required(client, factory):
    run = factory.run("alice")

    assert deploy(client, run.id, name="").status_code == 422


def test_download_returns_a_presigned_url(client, factory):
    run = factory.run("alice", deploy_artifact_key="run_1/bundle-v1.zip")

    response = client.get(f"/runs/{run.id}/deploy/download", headers=auth_header("alice"))

    assert response.status_code == 200
    url = response.json()["url"]
    assert "run_1/bundle-v1.zip" in url
    assert "Expires=" in url or "X-Amz-Expires" in url


def test_download_without_bundle_is_a_conflict(client, factory):
    run = factory.run("alice")

    assert client.get(f"/runs/{run.id}/deploy/download", headers=auth_header("alice")).status_code == 409


def test_cannot_download_another_users_bundle(client, factory):
    run = factory.run("bob", deploy_artifact_key="run_1/bundle.zip")

    assert client.get(f"/runs/{run.id}/deploy/download", headers=auth_header("alice")).status_code == 404
