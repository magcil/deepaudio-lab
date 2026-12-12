"""Dataset upload flow, quotas and ownership."""

from conftest import auth_header

from models.dataset import Dataset, DatasetStatus

# Admins can view splits of and delete any dataset (same as runs); confirming
# or failing an upload is owner-only for everyone.
ADMIN = ("regular", "admin")


def upload(client, user="alice", name="gtzan", paths=None, total_bytes=500):
    paths = paths if paths is not None else ["gtzan/train/dog/a.wav", "gtzan/train/siren/b.wav"]
    body = {"dataset_name": name, "description": "d", "paths": paths, "total_bytes": total_bytes}
    return client.post("/datasets/presigned", json=body, headers=auth_header(user))


def test_upload_registers_dataset_and_returns_one_url_per_file(client, db):
    response = upload(client)

    assert response.status_code == 201
    body = response.json()
    dataset = db.get(Dataset, body["dataset_id"])
    assert dataset.status == DatasetStatus.uploading
    assert dataset.s3_prefix == f"alice/{dataset.id}/"
    # The top-level folder name is dropped; keys live under the dataset prefix.
    assert [u["key"] for u in body["urls"]] == [
        f"alice/{dataset.id}/train/dog/a.wav",
        f"alice/{dataset.id}/train/siren/b.wav",
    ]
    assert all(u["url"].startswith("http://s3.test:8333/") for u in body["urls"])


def test_duplicate_dataset_name_is_rejected_per_user(client):
    assert upload(client, name="same").status_code == 201

    assert upload(client, name="same").status_code == 409
    assert upload(client, user="bob", name="same").status_code == 201


def test_upload_over_user_quota_is_rejected(client, factory):
    factory.dataset("alice", size=9_800)  # USER_SPACE_LIMIT is 10_000 in tests

    response = upload(client, total_bytes=500)

    assert response.status_code == 413


def test_upload_over_system_capacity_is_rejected(client, fake_s3):
    fake_s3.objects["someone/1/train/x.wav"] = 99_800  # TOTAL_STORAGE_LIMIT is 100_000 in tests

    assert upload(client, total_bytes=500).status_code == 507


def test_confirm_marks_dataset_ready_with_final_size(client, db):
    dataset_id = upload(client).json()["dataset_id"]

    response = client.post(
        f"/datasets/{dataset_id}/confirm", json={"size_bytes": 480, "num_files": 2}, headers=auth_header("alice")
    )

    assert response.status_code == 200
    assert response.json()["status"] == "ready"
    assert response.json()["size_bytes"] == 480


def test_report_error_marks_dataset_failed(client):
    dataset_id = upload(client).json()["dataset_id"]

    response = client.patch(f"/datasets/{dataset_id}/error", headers=auth_header("alice"))

    assert response.json()["status"] == "error"


def test_users_only_list_their_own_datasets(client, factory):
    factory.dataset("alice", name="mine")
    factory.dataset("bob", name="theirs")

    names = [d["name"] for d in client.get("/datasets", headers=auth_header("alice")).json()]

    assert names == ["mine"]


def test_splits_are_the_top_level_folders(client, factory, fake_s3):
    ds = factory.dataset("alice")
    for key in ("train/dog/a.wav", "train/siren/b.wav", "test/dog/c.wav", "validation/dog/d.wav"):
        fake_s3.objects[ds.s3_prefix + key] = 1

    response = client.get(f"/datasets/{ds.id}/splits", headers=auth_header("alice"))

    assert response.json() == ["test", "train", "validation"]


def test_owner_deletes_dataset_and_its_files(client, factory, db, deleted_prefixes):
    ds = factory.dataset("alice")
    ds_id, prefix = ds.id, ds.s3_prefix

    response = client.delete(f"/datasets/{ds_id}", headers=auth_header("alice"))

    assert response.status_code == 204
    db.expire_all()
    assert db.get(Dataset, ds_id) is None
    assert deleted_prefixes == [("raw-audios", prefix)]


def test_deleting_unknown_dataset_is_not_found(client):
    assert client.delete("/datasets/999", headers=auth_header("alice")).status_code == 404


def test_cannot_delete_another_users_dataset(client, factory, db, deleted_prefixes):
    ds = factory.dataset("bob")

    response = client.delete(f"/datasets/{ds.id}", headers=auth_header("alice"))

    assert response.status_code == 404
    assert deleted_prefixes == []


def test_cannot_confirm_another_users_dataset(client, factory):
    ds = factory.dataset("bob", status=DatasetStatus.uploading)

    response = client.post(
        f"/datasets/{ds.id}/confirm", json={"size_bytes": 1, "num_files": 1}, headers=auth_header("alice")
    )

    assert response.status_code == 404


def test_cannot_mark_another_users_dataset_failed(client, factory):
    ds = factory.dataset("bob")

    assert client.patch(f"/datasets/{ds.id}/error", headers=auth_header("alice")).status_code == 404


def test_cannot_list_splits_of_another_users_dataset(client, factory):
    ds = factory.dataset("bob")

    assert client.get(f"/datasets/{ds.id}/splits", headers=auth_header("alice")).status_code == 404


def test_another_users_dataset_looks_like_a_missing_one(client, factory):
    ds = factory.dataset("bob")

    theirs = client.delete(f"/datasets/{ds.id}", headers=auth_header("alice"))
    missing = client.delete("/datasets/999", headers=auth_header("alice"))

    # Same status and message shape, so ids can't be probed for existence.
    assert theirs.status_code == missing.status_code == 404
    assert theirs.json()["detail"] == f"Dataset '{ds.id}' not found"


# ── Admins ─────────────────────────────────────────────────────────────────────


def test_admin_can_delete_any_dataset(client, factory, db, deleted_prefixes):
    ds = factory.dataset("bob")
    ds_id, prefix = ds.id, ds.s3_prefix

    response = client.delete(f"/datasets/{ds_id}", headers=auth_header("root", roles=ADMIN))

    assert response.status_code == 204
    db.expire_all()
    assert db.get(Dataset, ds_id) is None
    assert deleted_prefixes == [("raw-audios", prefix)]


def test_admin_can_list_splits_of_any_dataset(client, factory, fake_s3):
    ds = factory.dataset("bob")
    fake_s3.objects[ds.s3_prefix + "train/dog/a.wav"] = 1

    response = client.get(f"/datasets/{ds.id}/splits", headers=auth_header("root", roles=ADMIN))

    assert response.json() == ["train"]


def test_admin_cannot_confirm_or_fail_another_users_upload(client, factory):
    ds = factory.dataset("bob", status=DatasetStatus.uploading)
    admin = auth_header("root", roles=ADMIN)

    confirm = client.post(f"/datasets/{ds.id}/confirm", json={"size_bytes": 1, "num_files": 1}, headers=admin)
    fail = client.patch(f"/datasets/{ds.id}/error", headers=admin)

    assert confirm.status_code == fail.status_code == 404
