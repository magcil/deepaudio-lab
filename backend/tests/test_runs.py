"""Run visibility and deletion are scoped to the owner; admins see everything."""

from conftest import EvaluationStatus, TrainingStatus, auth_header

from models.run import Run

ADMIN = ("regular", "admin")


def test_users_only_list_their_own_runs(client, factory):
    factory.run("alice", name="alice-run")
    factory.run("bob", name="bob-run")

    names = [r["name"] for r in client.get("/runs/", headers=auth_header("alice")).json()]

    assert names == ["alice-run"]


def test_admin_lists_all_runs(client, factory):
    factory.run("alice", name="alice-run")
    factory.run("bob", name="bob-run")

    names = {r["name"] for r in client.get("/runs/", headers=auth_header("root", roles=ADMIN)).json()}

    assert names == {"alice-run", "bob-run"}


def test_run_detail_includes_params_losses_and_report(client, factory):
    run = factory.run("alice")

    body = client.get(f"/runs/{run.id}", headers=auth_header("alice")).json()

    assert body["exp_params"]["backbone"] == "beats"
    assert body["losses"] == []
    assert body["classification_report"] is None


def test_cannot_view_another_users_run(client, factory):
    run = factory.run("bob")

    assert client.get(f"/runs/{run.id}", headers=auth_header("alice")).status_code == 404


def test_cannot_delete_another_users_run(client, factory, db):
    run = factory.run("bob")

    response = client.delete(f"/runs/{run.id}", headers=auth_header("alice"))

    assert response.status_code == 404
    assert db.get(Run, run.id) is not None


def test_owner_deletes_run_and_its_stored_files(client, factory, db, deleted_prefixes):
    run_id = factory.run("alice", deploy_artifact_key="run_x/bundle.zip").id

    response = client.delete(f"/runs/{run_id}", headers=auth_header("alice"))

    assert response.status_code == 204
    db.expire_all()
    assert db.get(Run, run_id) is None
    assert ("checkpoints", f"run_{run_id}/") in deleted_prefixes
    assert ("artifacts", f"run_{run_id}/") in deleted_prefixes


def test_admin_can_delete_any_run(client, factory):
    run = factory.run("bob")

    assert client.delete(f"/runs/{run.id}", headers=auth_header("root", roles=ADMIN)).status_code == 204


def test_evaluable_runs_are_trained_and_not_yet_evaluated(client, factory):
    factory.run("alice", name="ready")
    factory.run("alice", name="retry", evaluation_status=EvaluationStatus.failure)
    factory.run("alice", name="done", evaluation_status=EvaluationStatus.success)
    factory.run("alice", name="training", training_status=TrainingStatus.progress)
    factory.run("bob", name="not-mine")

    names = {r["name"] for r in client.get("/runs/type/train", headers=auth_header("alice")).json()}

    assert names == {"ready", "retry"}
