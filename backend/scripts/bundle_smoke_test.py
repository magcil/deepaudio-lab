"""End-to-end smoke test of the inference bundle a user downloads.

Builds a bundle with the platform's own `_build_zip`, follows the bundle
README (docker build, docker run) and checks the inference endpoint with the
kinds of audio users send: mono/stereo, different sample rates, short clips.

The model is a small untrained MobileNet created inside the bundle image (no
downloads), so predictions are meaningless; the test checks the plumbing:
settings from .env are applied, audio is decoded like training, responses are
valid JSON with the documented fields.

Requires Docker. Run from backend/:

    uv run python scripts/bundle_smoke_test.py

Exits non-zero if any check fails. Containers and the image are always removed.
"""

import io
import json
import math
import os
import socket
import struct
import subprocess
import sys
import tempfile
import time
import wave
import zipfile
from pathlib import Path

# storage.client (imported by deployment_service) requires these at import time.
os.environ.setdefault("S3_API", "http://unused")
os.environ.setdefault("AWS_ACCESS_KEY_ID", "unused")
os.environ.setdefault("AWS_SECRET_ACCESS_KEY", "unused")
os.environ.setdefault("DATABASE_URL", "postgresql://unused@localhost/unused")

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import requests  # noqa: E402

from services.deployment_service import _build_zip  # noqa: E402

IMAGE = "deepaudio-bundle-smoke"
CONTAINER = "deepaudio-bundle-smoke"
SAMPLE_RATE = 16000
SEGMENT_DURATION = 2.0
CHECKPOINT = "smoke_model.pt"
CLASS_MAPPING = {"dog": 0, "siren": 1}
# Must match backend/pyproject.toml (torch pin) and uv.lock (deepaudio-x).
TRAINING_VERSIONS = ("2.12.1", "0.4.7")

MAKE_CHECKPOINT = f"""
import torch
from deepaudiox import AudioClassifier
m = AudioClassifier(
    num_classes={len(CLASS_MAPPING)}, backbone="mobilenet_05_as", sample_rate={SAMPLE_RATE}, pretrained=False
)
torch.save({{"state_dict": m.state_dict(), "config": m.config}}, "/out/{CHECKPOINT}")
"""

failures: list[str] = []


def check(name: str, ok: bool, detail: object = "") -> None:
    print(f"{'PASS' if ok else 'FAIL'}  {name}  {detail}")
    if not ok:
        failures.append(name)


def run(*cmd: str) -> None:
    subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL)


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def wav(seconds: float, rate: int, channels: int = 1) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(channels)
        w.setsampwidth(2)
        w.setframerate(rate)
        frame = lambda i: struct.pack("<h", int(8000 * math.sin(2 * math.pi * 440 * i / rate)))  # noqa: E731
        w.writeframes(b"".join(frame(i) * channels for i in range(int(seconds * rate))))
    return buf.getvalue()


def main() -> int:
    with tempfile.TemporaryDirectory() as tmp:
        bundle = Path(tmp) / "my_model"
        port = free_port()
        try:
            # 1. Build the bundle exactly as the deployment worker does, then unzip it.
            #    The checkpoint is a placeholder until the image can create a real one.
            zip_bytes = _build_zip(
                checkpoint_bytes=b"placeholder",
                class_mapping=CLASS_MAPPING,
                sample_rate=SAMPLE_RATE,
                segment_duration=SEGMENT_DURATION,
                checkpoint_filename=CHECKPOINT,
            ).getvalue()
            zipfile.ZipFile(io.BytesIO(zip_bytes)).extractall(bundle)

            # 2. README step 2: docker build. Then use the image (it has torch and
            #    deepaudiox) to write a real checkpoint into the bundle and rebuild,
            #    which only re-runs the final COPY layer.
            print("building bundle image (first build downloads CPU PyTorch)…")
            run("docker", "build", "-q", "-t", IMAGE, str(bundle))
            run(
                "docker",
                "run",
                "--rm",
                "-v",
                f"{bundle / 'pretrained_models'}:/out",
                IMAGE,
                "python",
                "-c",
                MAKE_CHECKPOINT,
            )
            run("docker", "build", "-q", "-t", IMAGE, str(bundle))

            installed = subprocess.run(
                [
                    "docker",
                    "run",
                    "--rm",
                    IMAGE,
                    "python",
                    "-c",
                    "import importlib.metadata as m; print(m.version('torch').split('+')[0], m.version('deepaudio-x'))",
                ],
                capture_output=True,
                text=True,
                check=True,
            ).stdout.split()
            check("installs the training worker's torch / deepaudio-x", installed == list(TRAINING_VERSIONS), installed)

            # 3. README step 3: docker run, then /health.
            run("docker", "run", "-d", "--name", CONTAINER, "-p", f"127.0.0.1:{port}:8000", IMAGE)
            base = f"http://127.0.0.1:{port}"
            health = None
            for _ in range(120):
                try:
                    health = requests.get(f"{base}/health", timeout=2)
                    break
                except requests.ConnectionError:
                    time.sleep(1)
            check(
                "server starts and /health is ok",
                health is not None and health.json().get("status") == "ok",
                health.json() if health is not None else "no response",
            )
            check(
                "loads the checkpoint named in .env",
                health is not None and CHECKPOINT in health.json().get("model", ""),
            )

            # 4. README step 4: inference with the audio users actually send.
            def infer(audio: bytes, filename: str = "a.wav", **form):
                files = {"path": (filename, audio, "audio/wav")}
                return requests.post(f"{base}/inference/", files=files, data=form, timeout=120)

            def segments(response) -> int | None:
                labels = response.json()["result"]["segment_labels"]
                return None if labels is None else len(labels)

            expected_keys = {"final_label", "final_posterior", "segment_labels", "segment_posteriors"}
            six_seconds = round(6 / SEGMENT_DURATION)  # with the model's settings from .env

            r = infer(wav(6, SAMPLE_RATE))
            check("mono WAV at the model's rate → 200", r.status_code == 200, r.status_code)
            if r.status_code == 200:
                result = r.json()["result"]
                check("response has the documented fields", set(result) == expected_keys, sorted(result))
                check(
                    "label is one of the model's classes", result["final_label"] in CLASS_MAPPING, result["final_label"]
                )
                check(
                    "segments use SAMPLE_RATE and SEGMENT_DURATION from .env", segments(r) == six_seconds, segments(r)
                )

            r = infer(wav(6, SAMPLE_RATE, channels=2))
            check(
                "stereo WAV is mixed down → same segments",
                r.status_code == 200 and segments(r) == six_seconds,
                r.status_code,
            )

            r = infer(wav(6, 44100))
            check(
                "44.1 kHz WAV is resampled → same segments",
                r.status_code == 200 and segments(r) == six_seconds,
                r.status_code,
            )

            r = infer(wav(1.5, SAMPLE_RATE))
            check(
                "clip shorter than a segment is classified whole",
                r.status_code == 200 and segments(r) is None,
                r.status_code,
            )

            r = infer(wav(6, SAMPLE_RATE), segment_duration="3.0")
            check("segment_duration parameter is honoured", r.status_code == 200 and segments(r) == 2, r.status_code)

            check("audio under 1 s is rejected (400)", infer(wav(0.5, SAMPLE_RATE)).status_code == 400)
            check("unsupported extension is rejected (400)", infer(b"hello", filename="a.txt").status_code == 400)
            check(
                "undecodable audio is rejected (400)", infer(b"not audio at all", filename="a.wav").status_code == 400
            )
            check(
                "segment_duration over 10 s is rejected (400)",
                infer(wav(12, SAMPLE_RATE), segment_duration="11").status_code == 400,
            )
        except subprocess.CalledProcessError as err:
            failures.append(f"command failed: {' '.join(err.cmd[:3])}…")
            print(f"FAIL  {failures[-1]}")
        finally:
            if failures:
                logs = subprocess.run(["docker", "logs", CONTAINER], capture_output=True, text=True)
                print("--- server log (tail) ---\n" + "\n".join((logs.stdout + logs.stderr).splitlines()[-30:]))
            subprocess.run(["docker", "rm", "-f", CONTAINER], capture_output=True)
            subprocess.run(["docker", "rmi", "-f", IMAGE], capture_output=True)

    print(json.dumps({"failed": failures}) if failures else "ALL BUNDLE CHECKS PASSED")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
