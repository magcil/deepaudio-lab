"""Building the inference bundle ZIP (the Docker-level check is scripts/bundle_smoke_test.py)."""

import io
import json
import re
import tomllib
import zipfile
from pathlib import Path

import pytest
from conftest import TrainingStatus

import services.deployment_service as deployment_service
from exceptions.exceptions import EntityNotFoundError, InvalidStateError
from models.run import Run

BACKEND = Path(__file__).resolve().parents[1]
TEMPLATE = BACKEND / "deployment_template"


def build(**overrides) -> zipfile.ZipFile:
    args = {
        "checkpoint_bytes": b"weights",
        "class_mapping": {"dog": 0, "siren": 1},
        "sample_rate": 16000,
        "segment_duration": 2.0,
        "checkpoint_filename": "model.pt",
    }
    args.update(overrides)
    return zipfile.ZipFile(deployment_service._build_zip(**args))


def test_zip_contains_the_app_model_and_settings():
    z = build()

    assert set(z.namelist()) == {
        "Dockerfile",
        "requirements.txt",
        "README.md",
        "main.py",
        "config.py",
        "__init__.py",
        "routers/__init__.py",
        "routers/inference.py",
        "services/__init__.py",
        "services/inference_service.py",
        "pretrained_models/model.pt",
        "pretrained_models/class_mapping.json",
        ".env",
    }
    assert z.read("pretrained_models/model.pt") == b"weights"
    assert json.loads(z.read("pretrained_models/class_mapping.json")) == {"dog": 0, "siren": 1}
    assert z.read(".env").decode().splitlines() == [
        "SAMPLE_RATE=16000",
        "SEGMENT_DURATION=2.0",
        "CHECKPOINT_FILENAME=model.pt",
    ]


def test_dockerfile_does_not_override_the_bundles_settings():
    # Environment variables beat .env, so any default here would silently
    # replace the model's real sample rate / segment length / checkpoint.
    dockerfile = (TEMPLATE / "Dockerfile").read_text()
    for name in ("SAMPLE_RATE", "SEGMENT_DURATION", "CHECKPOINT_FILENAME"):
        assert not re.search(rf"^\s*(ARG|ENV)\b.*\b{name}\b|^\s+{name}=", dockerfile, re.MULTILINE), name


def test_bundle_uses_the_training_workers_versions():
    pyproject = tomllib.loads((BACKEND / "pyproject.toml").read_text())
    torch_pins = dict(p.split("==") for p in pyproject["project"]["optional-dependencies"]["cpu"])
    lock = tomllib.loads((BACKEND / "uv.lock").read_text())
    locked_deepaudiox = next(p["version"] for p in lock["package"] if p["name"] == "deepaudio-x")

    dockerfile = (TEMPLATE / "Dockerfile").read_text()
    requirements = (TEMPLATE / "requirements.txt").read_text()

    for package, version in torch_pins.items():
        assert f"{package}=={version}" in dockerfile, package
    assert f"deepaudio-x=={locked_deepaudiox}" in requirements


# ── build_bundle (the deployment worker's job) ──────────────────────────────────


class FakeStorage:
    def __init__(self, objects):
        self.objects = dict(objects)

    def get_object(self, Bucket, Key):  # noqa: N803 — boto3 argument names
        if (Bucket, Key) not in self.objects:
            raise KeyError(f"{Bucket}/{Key}")
        return {"Body": io.BytesIO(self.objects[(Bucket, Key)])}

    def put_object(self, Bucket, Key, Body, ContentType=None):  # noqa: N803
        self.objects[(Bucket, Key)] = Body


@pytest.fixture
def storage(monkeypatch):
    fake = FakeStorage({})
    monkeypatch.setattr(deployment_service, "s3_client", fake)
    return fake


def test_build_bundle_packages_the_runs_checkpoint_and_records_it(db, factory, storage):
    run = factory.run("alice")
    run.experiment_params.sample_rate = 32000
    run.experiment_params.segment_duration = None  # trained on full clips
    db.commit()
    storage.objects[("checkpoints", f"run_{run.id}/alice/model.pt")] = b"trained-weights"
    steps = []

    deployment_service.build_bundle(
        db, run.id, "alice", "urban v1!", progress_callback=lambda step, pct: steps.append(pct)
    )

    key = f"run_{run.id}/alice/urban_v1_.zip"  # bundle name is sanitised for the storage key
    z = zipfile.ZipFile(io.BytesIO(storage.objects[("artifacts", key)]))
    assert z.read("pretrained_models/model.pt") == b"trained-weights"
    assert "SAMPLE_RATE=32000" in z.read(".env").decode()
    assert "SEGMENT_DURATION=3.0" in z.read(".env").decode()  # default when trained on full clips
    db.expire_all()
    saved = db.get(Run, run.id)
    assert (saved.deploy_name, saved.deploy_artifact_key) == ("urban v1!", key)
    assert steps == sorted(steps) and steps[-1] == 85


def test_build_bundle_refuses_another_users_run(db, factory, storage):
    run = factory.run("bob")

    with pytest.raises(EntityNotFoundError):
        deployment_service.build_bundle(db, run.id, "alice", "x")


def test_build_bundle_refuses_an_untrained_run(db, factory, storage):
    run = factory.run("alice", training_status=TrainingStatus.failure)

    with pytest.raises(InvalidStateError):
        deployment_service.build_bundle(db, run.id, "alice", "x")
