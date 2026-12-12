"""Dataset upload flow, quotas and ownership."""

from urllib.parse import parse_qs, urlsplit

import pytest
from conftest import auth_header

from models.dataset import Dataset, DatasetStatus

# Admins can view splits of and delete any dataset (same as runs); confirming
# or failing an upload is owner-only for everyone.
ADMIN = ("regular", "admin")


DEFAULT_FILES = [("gtzan/train/dog/a.wav", 200), ("gtzan/train/siren/b.wav", 300)]


def upload(client, user="alice", name="gtzan", files=None):
    files = files if files is not None else DEFAULT_FILES
    body = {"dataset_name": name, "description": "d", "files": [{"path": p, "size": s} for p, s in files]}
    return client.post("/datasets/presigned", json=body, headers=auth_header(user))


def store(fake_s3, response, sizes=None):
    """Simulate the browser PUTting each file to its presigned URL."""
    urls = response.json()["urls"]
    sizes = sizes or [s for _, s in DEFAULT_FILES]
    for item, size in zip(urls, sizes, strict=False):
        fake_s3.objects[item["key"]] = size


def confirm(client, dataset_id, user="alice", body=None):
    return client.post(f"/datasets/{dataset_id}/confirm", json=body or {}, headers=auth_header(user))


# ── Requesting an upload ───────────────────────────────────────────────────────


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


def test_upload_urls_are_bound_to_each_files_size(client):
    urls = upload(client).json()["urls"]

    query = parse_qs(urlsplit(urls[0]["url"]).query)
    # SigV4 with content-length signed: storage rejects a body of any other size.
    assert query["X-Amz-Algorithm"] == ["AWS4-HMAC-SHA256"]
    assert "content-length" in query["X-Amz-SignedHeaders"][0].split(";")


def test_declared_size_is_reserved_while_uploading(client, db):
    dataset_id = upload(client).json()["dataset_id"]

    assert db.get(Dataset, dataset_id).size_bytes == 500


def test_duplicate_dataset_name_is_rejected_per_user(client):
    assert upload(client, name="same").status_code == 201

    assert upload(client, name="same").status_code == 409
    assert upload(client, user="bob", name="same").status_code == 201


@pytest.mark.parametrize(
    "files, problem",
    [
        ([], "no files"),
        ([("gtzan/train/dog/a.wav", 0)], "zero size"),
        ([("gtzan/train/dog/a.wav", -1_000_000_000_000)], "negative size"),
        ([("gtzan/train/dog/a.mp3", 10)], "not a .wav"),
        ([("gtzan/../../bob/1/train/a.wav", 10)], "parent directory segment"),
        ([("/etc/train/a.wav", 10)], "absolute path"),
        ([("gtzan\\train\\a.wav", 10)], "backslashes"),
        ([("a.wav", 10)], "no top-level folder"),
        ([("gtzan//a.wav", 10)], "empty segment"),
        ([("one/train/a.wav", 10), ("two/train/a.wav", 10)], "same storage key twice"),
    ],
)
def test_invalid_upload_requests_are_rejected(client, db, files, problem):
    response = upload(client, files=files)

    assert response.status_code == 422, problem
    assert db.query(Dataset).count() == 0


def test_too_many_files_are_rejected(client):
    files = [(f"ds/train/c/{i}.wav", 1) for i in range(1001)]  # MAX_DATASET_FILES is 1000 in tests

    assert upload(client, files=files).status_code == 422


def test_upload_over_user_quota_is_rejected(client, factory):
    factory.dataset("alice", size=9_800)  # USER_SPACE_LIMIT is 10_000 in tests

    assert upload(client).status_code == 413


def test_concurrent_uploads_cannot_each_use_the_full_quota(client):
    # Neither upload is confirmed yet, but the first one's reservation counts.
    assert upload(client, name="first", files=[("ds/train/c/a.wav", 6_000)]).status_code == 201

    assert upload(client, name="second", files=[("ds/train/c/a.wav", 6_000)]).status_code == 413


def test_upload_over_system_capacity_is_rejected(client, factory):
    factory.dataset("bob", size=99_800)  # TOTAL_STORAGE_LIMIT is 100_000 in tests

    assert upload(client).status_code == 507


# ── Finishing an upload ────────────────────────────────────────────────────────


def test_confirm_records_what_is_actually_stored_not_what_the_client_claims(client, fake_s3):
    response = upload(client)
    store(fake_s3, response, sizes=[150, 250])  # e.g. one file smaller than declared

    result = confirm(client, response.json()["dataset_id"], body={"size_bytes": 0, "num_files": 99})

    assert result.status_code == 200
    assert (result.json()["status"], result.json()["size_bytes"], result.json()["num_files"]) == ("ready", 400, 2)


def test_confirm_with_nothing_uploaded_fails_the_dataset(client, db):
    dataset_id = upload(client).json()["dataset_id"]

    assert confirm(client, dataset_id).status_code == 422
    dataset = db.get(Dataset, dataset_id)
    assert (dataset.status, dataset.size_bytes) == (DatasetStatus.error, 0)


def test_storing_more_than_reserved_is_rolled_back(client, db, fake_s3, deleted_prefixes):
    response = upload(client)
    dataset_id = response.json()["dataset_id"]
    store(fake_s3, response, sizes=[200, 9_000])  # backstop if storage ignored the signed size

    assert confirm(client, dataset_id).status_code == 413
    dataset = db.get(Dataset, dataset_id)
    assert (dataset.status, dataset.size_bytes) == (DatasetStatus.error, 0)
    assert deleted_prefixes == [("raw-audios", dataset.s3_prefix)]


def test_an_upload_can_only_be_finished_once(client, fake_s3):
    response = upload(client)
    store(fake_s3, response)
    dataset_id = response.json()["dataset_id"]
    assert confirm(client, dataset_id).status_code == 200

    assert confirm(client, dataset_id).status_code == 409
    assert client.patch(f"/datasets/{dataset_id}/error", headers=auth_header("alice")).status_code == 409


def test_report_error_marks_dataset_failed_and_counts_partial_files(client, fake_s3):
    response = upload(client)
    store(fake_s3, response, sizes=[200])  # only the first file made it

    result = client.patch(f"/datasets/{response.json()['dataset_id']}/error", headers=auth_header("alice"))

    assert (result.json()["status"], result.json()["size_bytes"], result.json()["num_files"]) == ("error", 200, 1)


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
