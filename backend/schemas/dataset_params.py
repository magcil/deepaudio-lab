from datetime import datetime

from pydantic import BaseModel, Field, field_validator, model_validator

from config.limits import MAX_DATASET_FILES


class UploadFileSpec(BaseModel):
    """One file the client intends to upload.

    The size is signed into the file's presigned URL, so storage only accepts a
    body of exactly this many bytes, and it is what the quota is checked against.
    """

    path: str = Field(min_length=1, max_length=1024, description="Relative path, e.g. 'gtzan/train/dog/a.wav'.")
    size: int = Field(gt=0, description="Exact file size in bytes.")

    @field_validator("path")
    @classmethod
    def validate_path(cls, v: str) -> str:
        """Accept only plain relative ``.wav`` paths with a top-level folder.

        Rejects absolute paths, backslashes, control characters and ``.``/``..``
        segments, so a path can never address anything outside the dataset's
        own storage prefix, whatever the storage backend does with such keys.
        """
        if v.startswith("/") or "\\" in v or any(ord(c) < 32 for c in v):
            raise ValueError("path must be a relative path using '/' separators")
        segments = v.split("/")
        if len(segments) < 2:
            raise ValueError("path must include the dataset's top-level folder, e.g. 'my_dataset/train/dog/a.wav'")
        if any(s in ("", ".", "..") for s in segments):
            raise ValueError("path must not contain empty, '.' or '..' segments")
        if not v.lower().endswith(".wav"):
            raise ValueError("only .wav files can be uploaded")
        return v

    @property
    def storage_suffix(self) -> str:
        """The path below the dataset's storage prefix (top-level folder dropped)."""
        return self.path.split("/", 1)[1]


class DatasetUploadRequest(BaseModel):
    dataset_name: str = Field(min_length=1, max_length=128)
    description: str | None = Field(default=None, max_length=500)
    files: list[UploadFileSpec] = Field(min_length=1, max_length=MAX_DATASET_FILES)

    @model_validator(mode="after")
    def unique_paths(self) -> "DatasetUploadRequest":
        # The top-level folder is dropped when building storage keys, so
        # uniqueness must hold without it ('a/x.wav' and 'b/x.wav' collide).
        keys = [f.storage_suffix for f in self.files]
        if len(set(keys)) != len(keys):
            raise ValueError("each file path must be unique within the dataset")
        return self

    @property
    def total_bytes(self) -> int:
        return sum(f.size for f in self.files)


class PresignedUrlItem(BaseModel):
    path: str
    key: str
    url: str


class DatasetUploadResponse(BaseModel):
    dataset_id: int
    urls: list[PresignedUrlItem]


class DatasetResponse(BaseModel):
    id: int
    name: str
    description: str | None
    s3_prefix: str
    size_bytes: int
    num_files: int
    status: str
    created_at: datetime
