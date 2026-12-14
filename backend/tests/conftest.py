"""Shared test setup.

Tests run against real PostgreSQL and Redis (GitHub Actions service containers
in CI, or the local compose stack), with storage, Celery dispatch and Keycloak
replaced at their boundaries:

- Postgres: a dedicated database whose name must end in ``_test``. It is
  created if missing, and every table is truncated after each test.
- Redis: DB 15 by default (never DB 0, which the app uses). Flushed after each test.
- Keycloak: tokens are real RS256 JWTs signed with a key generated here; only
  the JWKS lookup is stubbed, so the real verification code path runs.
- S3 / SeaweedFS Filer: storage calls are replaced with in-memory fakes.
- Celery: ``send_task`` is recorded instead of enqueued.

Configuration is pinned *before* any app module is imported, because several
modules read it at import time (and `load_dotenv` never overrides values that
are already set, so a developer's backend/.env can't leak into tests).
"""

import os
import time
import uuid
from types import SimpleNamespace
from urllib.parse import urlparse

# ── Pin configuration before importing the app ────────────────────────────────
TEST_ENV = {
    "DATABASE_URL": os.getenv("TEST_DATABASE_URL", "postgresql://deepaudio:deepaudio@localhost:5432/deepaudio_test"),
    "CELERY_BROKER_URL": os.getenv("TEST_REDIS_URL", "redis://localhost:6379/15"),
    "KEYCLOAK_SERVER_URL": "http://keycloak.test",
    "KEYCLOAK_REALM": "test",
    "KEYCLOAK_CLIENT_ID": "deepaudiolab",
    "KEYCLOAK_ISSUER": "http://public.keycloak.test/realms/test",
    "S3_API": "http://s3.test:8333",
    "S3_PUBLIC_URL": "http://s3.test:8333",
    "AWS_ACCESS_KEY_ID": "test",
    "AWS_SECRET_ACCESS_KEY": "test",
    "SEAWEEDFS_FILER_URL": "http://filer.test:8888",
    # Limits pinned so tests don't depend on defaults or local overrides.
    "USER_SPACE_LIMIT": "10000",
    "TOTAL_STORAGE_LIMIT": "100000",
    "MAX_DATASET_FILES": "1000",
    "MAX_SEGMENT_DURATION": "5.0",
    "MAX_EPOCHS": "80",
    "MAX_BATCH_SIZE": "128",
    "MAX_NUM_WORKERS": "8",
    "MAX_USER_TRAININGS": "1",
    "MAX_SYSTEM_TRAININGS": "2",
    "MAX_USER_EVALUATIONS": "1",
    "MAX_SYSTEM_EVALUATIONS": "2",
    "MAX_USER_JOBS": "2",
    "MAX_SYSTEM_JOBS": "3",
}
TEST_ENV["REDIS_URL"] = TEST_ENV["CELERY_BROKER_URL"]
os.environ.update(TEST_ENV)

_db_name = urlparse(TEST_ENV["DATABASE_URL"]).path.lstrip("/")
_redis_db = urlparse(TEST_ENV["REDIS_URL"]).path.lstrip("/") or "0"
if not _db_name.endswith("_test"):
    raise RuntimeError(f"Refusing to run tests against database {_db_name!r}: its name must end in '_test'.")
if _redis_db == "0":
    raise RuntimeError("Refusing to run tests against Redis DB 0 (the app's database). Use e.g. /15.")


def _ensure_test_database() -> None:
    """Create the test database on first use (handy against the local compose Postgres)."""
    import psycopg2
    from psycopg2 import sql

    url = urlparse(TEST_ENV["DATABASE_URL"])
    conn = psycopg2.connect(
        dbname="postgres", user=url.username, password=url.password, host=url.hostname, port=url.port or 5432
    )
    conn.autocommit = True
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT 1 FROM pg_database WHERE datname = %s", (_db_name,))
            if cur.fetchone() is None:
                cur.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(_db_name)))
    finally:
        conn.close()


_ensure_test_database()

# ── App imports (after env is pinned) ─────────────────────────────────────────
import jwt  # noqa: E402
import pytest  # noqa: E402
from cryptography.hazmat.primitives.asymmetric import rsa  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import text  # noqa: E402

import auth.service  # noqa: E402
import models  # noqa: E402, F401 — registers all models
from api import app  # noqa: E402  (creates the tables)
from db.session import Base, SessionLocal, engine  # noqa: E402
from models.dataset import Dataset, DatasetStatus  # noqa: E402
from models.experiment_params import ExperimentParams  # noqa: E402
from models.run import EvaluationStatus, Run, TaskType, TrainingStatus  # noqa: E402
from models.user import User  # noqa: E402
from services import worker_capabilities  # noqa: E402
from services.redis_client import redis_client  # noqa: E402
from worker.app import celery_app  # noqa: E402

# ── Auth: real JWTs signed with a throwaway key ───────────────────────────────
_SIGNING_KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
_OTHER_KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)


class _StubJWKS:
    """Stands in for PyJWKClient: always returns our test public key."""

    def get_signing_key_from_jwt(self, token):
        return SimpleNamespace(key=_SIGNING_KEY.public_key())


auth.service.jwks_client = _StubJWKS()


def make_token(
    sub: str,
    username: str | None = None,
    roles: tuple[str, ...] = (),
    expires_in: float = 300,
    key=None,
    **extra_claims,
) -> str:
    """Create a signed access token like the ones Keycloak issues.

    `roles` are client roles; `extra_claims` override or add top-level claims.
    """
    now = int(time.time())
    claims = {
        "sub": sub,
        "preferred_username": username or sub,
        "email": f"{username or sub}@example.com",
        "iss": TEST_ENV["KEYCLOAK_ISSUER"],
        "azp": TEST_ENV["KEYCLOAK_CLIENT_ID"],
        "realm_access": {"roles": ["offline_access"]},
        "resource_access": {TEST_ENV["KEYCLOAK_CLIENT_ID"]: {"roles": list(roles)}},
        "iat": now,
        "exp": now + int(expires_in),
        **extra_claims,
    }
    return jwt.encode(claims, key or _SIGNING_KEY, algorithm="RS256")


OTHER_SIGNING_KEY = _OTHER_KEY


# ── Per-test isolation ─────────────────────────────────────────────────────────
@pytest.fixture(autouse=True)
def _clean_state():
    yield
    tables = ", ".join(f'"{t.name}"' for t in reversed(Base.metadata.sorted_tables))
    with engine.begin() as conn:
        conn.execute(text(f"TRUNCATE {tables} RESTART IDENTITY CASCADE"))
    redis_client.flushdb()


@pytest.fixture
def db():
    session = SessionLocal()
    try:
        yield session
    finally:
        session.close()


@pytest.fixture
def client():
    # Not used as a context manager, so the app lifespan (which needs real S3) doesn't run.
    return TestClient(app)


@pytest.fixture
def capabilities():
    """Publish a training worker's capabilities, as a running worker would."""
    caps = {
        "backbones": ["beats", "passt"],
        "pooling_methods": ["gap", "simpool"],
        "devices": ["cpu", "cuda"],
        "cuda_available": True,
        "mps_available": False,
        "gpu_indexes": [0],
    }
    worker_capabilities.publish(caps, ttl_seconds=60)
    return caps


# ── Boundary fakes: Celery, S3, Filer ─────────────────────────────────────────
@pytest.fixture(autouse=True)
def sent_tasks(monkeypatch):
    """Record Celery dispatches instead of enqueueing real jobs."""
    calls = []

    def fake_send_task(name, args=None, kwargs=None, **_):
        task_id = str(uuid.uuid4())
        calls.append(SimpleNamespace(name=name, args=args or [], kwargs=kwargs or {}, id=task_id))
        return SimpleNamespace(id=task_id)

    monkeypatch.setattr(celery_app, "send_task", fake_send_task)
    return calls


class FakeS3:
    """Minimal in-memory stand-in for the boto3 calls the API makes."""

    def __init__(self):
        self.objects: dict[str, int] = {}  # key -> size, all in the data bucket

    def get_paginator(self, _name):
        return self

    def paginate(self, Bucket, Prefix="", Delimiter=None):  # noqa: N803 — boto3 argument names
        keys = [k for k in self.objects if k.startswith(Prefix)]
        if Delimiter:
            prefixes = sorted({Prefix + k[len(Prefix) :].split(Delimiter, 1)[0] + Delimiter for k in keys})
            yield {"CommonPrefixes": [{"Prefix": p} for p in prefixes]}
        else:
            yield {"Contents": [{"Key": k, "Size": self.objects[k]} for k in keys]}


@pytest.fixture(autouse=True)
def fake_s3(monkeypatch):
    import services.dataset_service as dataset_service

    s3 = FakeS3()
    monkeypatch.setattr(dataset_service, "s3_client", s3)
    return s3


@pytest.fixture(autouse=True)
def deleted_prefixes(monkeypatch):
    """Record SeaweedFS Filer prefix deletions instead of calling the Filer."""
    import services.run_service as run_service
    import services.storage_service as storage_service

    calls = []

    def fake_delete_prefix(bucket, prefix):
        calls.append((bucket, prefix))

    monkeypatch.setattr(storage_service, "delete_prefix", fake_delete_prefix)
    monkeypatch.setattr(run_service, "delete_prefix", fake_delete_prefix)
    return calls


@pytest.fixture(autouse=True)
def class_mapping(monkeypatch):
    """Class discovery for a training split normally lists S3 folders."""
    import services.run_service as run_service

    mapping = {"dog": 0, "siren": 1}
    monkeypatch.setattr(run_service, "get_class_mapping_from_s3_dataset", lambda **_: dict(mapping))
    return mapping


# ── Data factories ─────────────────────────────────────────────────────────────
class Factory:
    """Creates committed rows directly in the test database."""

    def __init__(self, session):
        self.db = session

    def user(self, sub: str) -> User:
        user = self.db.get(User, sub)
        if user is None:
            user = User(id=sub, username=sub, email=f"{sub}@example.com")
            self.db.add(user)
            self.db.commit()
        return user

    def dataset(self, owner: str, name: str = "ds", status=DatasetStatus.ready, size: int = 100, created_at=None):
        self.user(owner)
        ds = Dataset(user_id=owner, name=name, s3_prefix="", size_bytes=size, num_files=2, status=status)
        if created_at is not None:
            ds.created_at = created_at
        self.db.add(ds)
        self.db.commit()
        ds.s3_prefix = f"{owner}/{ds.id}/"
        self.db.commit()
        return ds

    def run(
        self,
        owner: str,
        name: str | None = None,
        training_status=TrainingStatus.success,
        evaluation_status=None,
        task_type=TaskType.train,
        task_id: str | None = None,
        deploy_task_id: str | None = None,
        deploy_artifact_key: str | None = None,
        has_evaluation: bool = False,
        created_at=None,
        dataset_id: int = 1,
    ) -> Run:
        self.user(owner)
        run = Run(
            created_by=owner,
            name=name or f"run-{uuid.uuid4().hex[:8]}",
            task_type=task_type,
            training_status=training_status,
            evaluation_status=evaluation_status,
            task_id=task_id,
            deploy_task_id=deploy_task_id,
            deploy_artifact_key=deploy_artifact_key,
            has_evaluation=has_evaluation,
        )
        if created_at is not None:
            run.created_at = created_at
        run.experiment_params = ExperimentParams(
            class_mapping={"0": "dog", "1": "siren"},
            n_classes=2,
            backbone="beats",
            pretrained_backbone=True,
            pooling="gap",
            freeze_backbone=False,
            path_to_checkpoint="model",
            dataset_id=dataset_id,
            dataset_name="ds",
            path_to_train="train",
        )
        self.db.add(run)
        self.db.commit()
        return run


@pytest.fixture
def factory(db):
    return Factory(db)


def auth_header(sub: str, roles: tuple[str, ...] = (), **kwargs) -> dict[str, str]:
    return {"Authorization": f"Bearer {make_token(sub, roles=roles, **kwargs)}"}


__all__ = [
    "OTHER_SIGNING_KEY",
    "EvaluationStatus",
    "TaskType",
    "TrainingStatus",
    "auth_header",
    "make_token",
]
