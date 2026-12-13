"""Dataset uploads and storage accounting.

Quota enforcement never trusts sizes reported by the browser:

1. ``request_upload`` checks the declared total against the user's and the
   platform's limits and *reserves* it (stored as the dataset's ``size_bytes``
   while uploading), so concurrent uploads can't each pass the check.
2. Each presigned URL is signed for one file's exact size; storage rejects any
   other body size.
3. ``confirm_upload`` / ``report_error`` measure what actually landed in
   storage and record that. Anything larger than the reservation is deleted.
"""

from dotenv import load_dotenv
from sqlalchemy.orm import Session

from config.limits import TOTAL_STORAGE_LIMIT, USER_SPACE_LIMIT
from exceptions.exceptions import (
    EntityNotFoundError,
    InsufficientStorageError,
    InvalidStateError,
    QuotaExceededError,
    UnprocessableEntityError,
)
from models.dataset import Dataset, DatasetStatus
from repositories import dataset_repository
from schemas.dataset_params import UploadFileSpec
from services import storage_service
from services.storage_service import put_user_presigned_url
from storage.client import DATA_BUCKET, s3_client

load_dotenv()


def _measure(prefix: str) -> tuple[int, int]:
    """Return (total bytes, file count) actually stored under a dataset prefix."""
    total = count = 0
    for page in s3_client.get_paginator("list_objects_v2").paginate(Bucket=DATA_BUCKET, Prefix=prefix):
        for obj in page.get("Contents", []):
            total += obj["Size"]
            count += 1
    return total, count


def request_upload(
    db: Session,
    user_id: str,
    dataset_name: str,
    description: str | None,
    files: list[UploadFileSpec],
) -> dict:
    """Check quota, reserve space, register a new dataset and return presigned upload URLs.

    Args:
        db (Session): Active SQLAlchemy session.
        user_id (str): Owner of the dataset.
        dataset_name (str): Human-readable name for the new dataset.
            Must be unique per user.
        description (str | None): Optional free-text description.
        files (list[UploadFileSpec]): Validated relative ``.wav`` paths with
            their exact sizes (e.g. ``gtzan/train/blues/track01.wav``).

    Raises:
        InsufficientStorageError: If the upload would exceed ``TOTAL_STORAGE_LIMIT`` (→ 507).
        QuotaExceededError: If the upload would exceed ``USER_SPACE_LIMIT`` (→ 413).
        DuplicateEntityError: If the user already has a dataset with the same name (→ 409).

    Returns:
        dict: ``{"dataset_id": int, "urls": [{"path", "key", "url"}, ...]}``
    """
    total_bytes = sum(f.size for f in files)
    # Both totals include in-progress uploads, whose reservations are stored
    # in size_bytes until they are confirmed or fail.
    total_used_by_system = dataset_repository.get_total_size(db)
    used = dataset_repository.get_total_size_by_user(db, user_id)

    if total_used_by_system + total_bytes > TOTAL_STORAGE_LIMIT:
        raise InsufficientStorageError(used=total_used_by_system, limit=TOTAL_STORAGE_LIMIT, requested=total_bytes)
    if used + total_bytes > USER_SPACE_LIMIT:
        raise QuotaExceededError(used=used, limit=USER_SPACE_LIMIT, requested=total_bytes)

    dataset = Dataset(
        user_id=user_id,
        name=dataset_name,
        description=description,
        s3_prefix="",
        size_bytes=total_bytes,  # reservation; replaced by the measured size later
        num_files=len(files),
    )
    created = dataset_repository.create(db, dataset)
    created = dataset_repository.set_s3_prefix(db, created, f"{user_id}/{created.id}/")

    urls = []
    for f in files:
        key, url = put_user_presigned_url(
            user=user_id,
            bucket=DATA_BUCKET,
            suffix_file_path=f"{created.id}/{f.storage_suffix}",
            content_length=f.size,
        )
        urls.append({"path": f.path, "key": key, "url": url})

    return {"dataset_id": created.id, "urls": urls}


def _uploading_dataset(db: Session, dataset_id: int, owner_id: str) -> Dataset:
    dataset = dataset_repository.get_by_id(db, dataset_id, owner_id=owner_id)
    if dataset is None:
        raise EntityNotFoundError("Dataset", dataset_id)
    if dataset.status != DatasetStatus.uploading:
        raise InvalidStateError(f"Dataset upload is already finished (status: {dataset.status.value}).")
    return dataset


def confirm_upload(db: Session, dataset_id: int, owner_id: str) -> dict:
    """Mark a dataset upload as complete, recording the size actually stored.

    Called by the frontend after all presigned uploads have succeeded. The
    size and file count are measured from storage, never taken from the client.

    Args:
        db (Session): Active SQLAlchemy session.
        dataset_id (int): ID of the dataset to confirm.
        owner_id (str): The uploading user; only their own dataset can be confirmed.

    Raises:
        EntityNotFoundError: If no dataset with the given ID exists for this user (→ 404).
        InvalidStateError: If the upload was already confirmed or marked failed (→ 409).
        UnprocessableEntityError: If no files were uploaded (→ 422).
        QuotaExceededError: If more data was stored than was reserved; the
            files are deleted and the dataset is marked failed (→ 413).

    Returns:
        dict: Serialized Dataset with status set to ``ready``.
    """
    dataset = _uploading_dataset(db, dataset_id, owner_id)
    reserved = dataset.size_bytes
    size_bytes, num_files = _measure(dataset.s3_prefix)

    if num_files == 0:
        dataset_repository.update_status(db, dataset_id, DatasetStatus.error, size_bytes=0, num_files=0)
        raise UnprocessableEntityError("No files were uploaded for this dataset.")

    if size_bytes > reserved:
        # Signed Content-Length makes this unreachable with a correctly behaving
        # storage backend; kept as a backstop so quota can never be exceeded.
        storage_service.delete_dataset_files(dataset.s3_prefix)
        dataset_repository.update_status(db, dataset_id, DatasetStatus.error, size_bytes=0, num_files=0)
        raise QuotaExceededError(used=0, limit=reserved, requested=size_bytes)

    dataset = dataset_repository.confirm(db, dataset_id, size_bytes, num_files, owner_id=owner_id)
    return _serialize(dataset)


def report_error(db: Session, dataset_id: int, owner_id: str) -> dict:
    """Mark a dataset upload as failed.

    Called by the frontend when one or more presigned uploads fail and
    the upload cannot be recovered. Files that did arrive stay in storage
    (and keep counting toward the quota) until the user deletes the dataset.

    Args:
        db (Session): Active SQLAlchemy session.
        dataset_id (int): ID of the dataset to mark as failed.
        owner_id (str): The uploading user; only their own dataset can be updated.

    Raises:
        EntityNotFoundError: If no dataset with the given ID exists for this user (→ 404).
        InvalidStateError: If the upload was already confirmed or marked failed (→ 409).

    Returns:
        dict: Serialized Dataset with status set to ``error``.
    """
    dataset = _uploading_dataset(db, dataset_id, owner_id)
    size_bytes, num_files = _measure(dataset.s3_prefix)
    dataset = dataset_repository.update_status(
        db, dataset_id, DatasetStatus.error, size_bytes=size_bytes, num_files=num_files
    )
    return _serialize(dataset)


def delete(db: Session, dataset_id: int, owner_id: str | None = None) -> None:
    """Delete a dataset and all its files from storage.

    Storage is cleared before the DB row is removed so that a storage
    failure leaves the record intact and the dataset remains trackable.

    Args:
        db (Session): Active SQLAlchemy session.
        dataset_id (int): Primary key of the Dataset to delete.
        owner_id (str | None): Restrict to datasets owned by this user. None
            (admins, and the reaper's retention sweep) can delete any dataset.

    Raises:
        EntityNotFoundError: If no matching dataset exists.
    """
    dataset = dataset_repository.get_by_id(db, dataset_id, owner_id=owner_id)
    if dataset is None:
        raise EntityNotFoundError("Dataset", dataset_id)
    storage_service.delete_dataset_files(str(dataset.s3_prefix))
    dataset_repository.delete(db, dataset_id)


def get_splits(db: Session, dataset_id: int, owner_id: str | None = None) -> list[str]:
    """List the top-level split directories stored under a dataset's S3 prefix.

    Uses the S3 delimiter API to discover virtual subdirectories without
    downloading any file content (e.g. ``["train", "val"]``).

    Args:
        db (Session): Active SQLAlchemy session.
        dataset_id (int): Primary key of the Dataset to inspect.
        owner_id (str | None): Restrict to datasets owned by this user. None
            (admins) can inspect any dataset.

    Raises:
        EntityNotFoundError: If no matching dataset exists.

    Returns:
        list[str]: Sorted list of split names found directly under the prefix.
    """
    dataset = dataset_repository.get_by_id(db, dataset_id, owner_id=owner_id)
    if dataset is None:
        raise EntityNotFoundError("Dataset", dataset_id)

    prefix = str(dataset.s3_prefix)
    paginator = s3_client.get_paginator("list_objects_v2")
    splits: list[str] = []
    for page in paginator.paginate(Bucket=DATA_BUCKET, Prefix=prefix, Delimiter="/"):
        for cp in page.get("CommonPrefixes", []):
            split = cp["Prefix"].rstrip("/").split("/")[-1]
            splits.append(split)

    return sorted(splits)


def get_all_for_user(db: Session, user_id: str) -> list[dict]:
    """Retrieve all datasets owned by a user.

    Args:
        db (Session): Active SQLAlchemy session.
        user_id (str): Owner identifier to filter by.

    Returns:
        list[dict]: Serialized list of Dataset records.
    """
    datasets = dataset_repository.get_by_user(db, user_id)
    return [_serialize(d) for d in datasets]


def _serialize(dataset: Dataset) -> dict:
    return {
        "id": dataset.id,
        "name": dataset.name,
        "description": dataset.description,
        "s3_prefix": dataset.s3_prefix,
        "size_bytes": dataset.size_bytes,
        "num_files": dataset.num_files,
        "status": dataset.status,
        "created_at": dataset.created_at,
    }
