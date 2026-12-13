from storage.client import DATA_BUCKET
from storage.filer import delete_prefix
from storage.s3_storage import put_presigned_url


def delete_dataset_files(s3_prefix: str) -> None:
    """Delete all files belonging to a dataset from storage.

    Args:
        s3_prefix: Key prefix of the dataset (e.g. ``"default/gtzan/"``).
    """
    delete_prefix(bucket=DATA_BUCKET, prefix=s3_prefix)


def put_user_presigned_url(
    user: str, bucket: str, suffix_file_path: str, content_length: int, expires_in: int = 3600
) -> tuple[str, str]:
    """Generate a presigned PUT URL for a user-specific path in the given bucket.

    Args:
        user: Username to include in the path.
        bucket: Target bucket name, either DATA_BUCKET or CHECKPOINTS_BUCKET.
        suffix_file_path: Additional file path suffix (e.g., filename) to append after the user.
        content_length: Exact size in bytes the upload must have (signed into the URL).
        expires_in: Time in seconds for the presigned URL to remain valid (default 3600 seconds).

    Returns:
        Tuple of (key, presigned URL) for the specified user path.
    """
    key = f"{user}/{suffix_file_path}"
    url = put_presigned_url(bucket=bucket, key=key, content_length=content_length, expires_in=expires_in)
    return key, url
