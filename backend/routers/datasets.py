from fastapi import APIRouter, Depends, status
from sqlalchemy.orm import Session

from auth.service import get_current_user
from db.session import get_db
from schemas.dataset_params import (
    DatasetResponse,
    DatasetUploadRequest,
    DatasetUploadResponse,
)
from schemas.user_info import UserInfo
from services import dataset_service, limit_service

router = APIRouter(prefix="/datasets", tags=["Datasets"])


@router.get("/limits", status_code=status.HTTP_200_OK)
def get_storage_limits(_: UserInfo = Depends(get_current_user)):
    """Return storage limits relevant to the user (e.g. per-user upload quota)."""
    return limit_service.get_storage_limits()


@router.post(
    "/presigned",
    status_code=status.HTTP_201_CREATED,
    response_model=DatasetUploadResponse,
)
def request_upload(
    request: DatasetUploadRequest, db: Session = Depends(get_db), user: UserInfo = Depends(get_current_user)
):
    """Check quota, register a new dataset, and return presigned upload URLs.

    Each URL only accepts a body of the declared size for that file.

    Args:
        request (DatasetUploadRequest): Dataset name, optional description, and
            the files to upload with their exact sizes.
        db (Session): SQLAlchemy session injected by FastAPI.
        user (UserInfo): The authenticated user resolved by `get_current_user`.

    Raises:
        QuotaExceededError: If the upload would exceed the user's storage limit (→ 413).
        InsufficientStorageError: If the platform is at capacity (→ 507).
        DuplicateEntityError: If the user already has a dataset with the same name (→ 409).

    Returns:
        DatasetUploadResponse: The new dataset ID and a presigned URL for each file.
    """
    return dataset_service.request_upload(
        db=db,
        user_id=user.sub,
        dataset_name=request.dataset_name,
        description=request.description,
        files=request.files,
    )


@router.post(
    "/{dataset_id}/confirm",
    status_code=status.HTTP_200_OK,
    response_model=DatasetResponse,
)
def confirm_upload(
    dataset_id: int,
    db: Session = Depends(get_db),
    user: UserInfo = Depends(get_current_user),
):
    """Mark a dataset upload as complete, recording the size actually stored.

    Only the uploader can confirm their own dataset (admins included). The size
    and file count are measured from storage; any request body is ignored.

    Args:
        dataset_id (int): ID of the dataset to confirm.
        db (Session): SQLAlchemy session injected by FastAPI.
        user (UserInfo): The authenticated user resolved by `get_current_user`.

    Raises:
        EntityNotFoundError: If the user has no dataset with the given ID (→ 404).
        InvalidStateError: If the upload already finished (→ 409).
        UnprocessableEntityError: If no files were uploaded (→ 422).
        QuotaExceededError: If more data was stored than reserved (→ 413).

    Returns:
        DatasetResponse: Updated dataset record with status set to ``ready``.
    """
    return dataset_service.confirm_upload(db=db, dataset_id=dataset_id, owner_id=user.sub)


@router.patch(
    "/{dataset_id}/error",
    status_code=status.HTTP_200_OK,
    response_model=DatasetResponse,
)
def report_error(dataset_id: int, db: Session = Depends(get_db), user: UserInfo = Depends(get_current_user)):
    """Mark a dataset upload as failed.

    Only the uploader can update their own dataset (admins included).

    Args:
        dataset_id (int): ID of the dataset to mark as failed.
        db (Session): SQLAlchemy session injected by FastAPI.
        user (UserInfo): The authenticated user resolved by `get_current_user`.

    Raises:
        EntityNotFoundError: If the user has no dataset with the given ID (→ 404).

    Returns:
        DatasetResponse: Updated dataset record with status set to ``error``.
    """
    return dataset_service.report_error(db=db, dataset_id=dataset_id, owner_id=user.sub)


@router.get(
    "",
    status_code=status.HTTP_200_OK,
    response_model=list[DatasetResponse],
)
def get_datasets(db: Session = Depends(get_db), user: UserInfo = Depends(get_current_user)):
    """Retrieve all datasets owned by the authenticated user.

    Args:
        db (Session): SQLAlchemy session injected by FastAPI.
        user (UserInfo): The authenticated user resolved by `get_current_user`.

    Returns:
        list[DatasetResponse]: All dataset records for the authenticated user.
    """
    return dataset_service.get_all_for_user(db=db, user_id=user.sub)


@router.get(
    "/{dataset_id}/splits",
    status_code=status.HTTP_200_OK,
    response_model=list[str],
)
def get_splits(dataset_id: int, db: Session = Depends(get_db), user: UserInfo = Depends(get_current_user)):
    """List available split directories stored under a dataset's S3 prefix.

    Admins can inspect any dataset; regular users only their own.

    Args:
        dataset_id (int): ID of the dataset to inspect.
        db (Session): SQLAlchemy session injected by FastAPI.
        user (UserInfo): The authenticated user resolved by `get_current_user`.

    Raises:
        EntityNotFoundError: If no visible dataset with the given ID exists (→ 404).

    Returns:
        list[str]: Split names found directly under the dataset prefix
            (e.g. ``["train", "val"]``).
    """
    owner_id = None if user.is_admin else user.sub
    return dataset_service.get_splits(db=db, dataset_id=dataset_id, owner_id=owner_id)


@router.delete("/{dataset_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_dataset(dataset_id: int, db: Session = Depends(get_db), user: UserInfo = Depends(get_current_user)):
    """Delete a dataset and all its files from storage.

    Admins can delete any dataset; regular users only their own.

    Args:
        dataset_id (int): ID of the dataset to delete.
        db (Session): SQLAlchemy session injected by FastAPI.
        user (UserInfo): The authenticated user resolved by `get_current_user`.

    Raises:
        EntityNotFoundError: If no visible dataset with the given ID exists (→ 404).
    """
    owner_id = None if user.is_admin else user.sub
    dataset_service.delete(db=db, dataset_id=dataset_id, owner_id=owner_id)
