# DeepAudio Lab — Inference Bundle

This bundle contains a self-contained audio classification inference server
built from your trained model. It runs as a FastAPI application inside a
Docker container, on the CPU.

## Requirements

- [Docker](https://docs.docker.com/get-docker/) installed and running on your machine.

## 1 — Unzip the bundle

```bash
unzip <your-bundle-name>.zip -d my_model
cd my_model
```

## 2 — Build the Docker image

```bash
docker build -t deepaudio-inference .
```

The build installs the Python dependencies (CPU-only PyTorch and the same
library versions the model was trained with) and packages the model checkpoint
into the image. The first build takes a minute or two; later builds are faster
thanks to Docker's layer cache.

## 3 — Run the inference server

```bash
docker run -d -p 8000:8000 deepaudio-inference
```

The server listens on `http://localhost:8000`. If port 8000 is already in use
on your machine, publish it on another port, for example `-p 8080:8000`, and use
that port in the commands below.

Check that it is healthy:

```bash
curl http://localhost:8000/health
```

Expected response (the file name is your model's checkpoint name):

```json
{"status": "ok", "model": "loaded: /app/deployment/pretrained_models/<checkpoint-name>.pt"}
```

## 4 — Run inference

Send a WAV, FLAC or MP3 file to the `/inference/` endpoint:

```bash
curl -X POST http://localhost:8000/inference/ \
  -F "path=@/path/to/audio.wav"
```

Audio can have any sample rate and be mono or stereo: it is resampled to the
rate the model was trained at and mixed down to mono, exactly as during
training.

### Optional parameter

| Parameter | Type | Default | Description |
|---|---|---|---|
| `segment_duration` | float | the segment duration the model was trained with | Length in seconds of each analysis segment (max 10) |

Longer recordings are split into segments of this length (the last one is
padded), each segment is classified, and the final label is decided by majority
vote across segments. A clip no longer than one segment is classified as a
whole.

Example:

```bash
curl -X POST http://localhost:8000/inference/ \
  -F "path=@/path/to/audio.wav" \
  -F "segment_duration=3.0"
```

### Response

```json
{
  "result": {
    "final_label": "blues",
    "final_posterior": 0.82,
    "segment_labels": ["blues", "blues", "jazz"],
    "segment_posteriors": [0.91, 0.84, 0.47]
  }
}
```

| Field | Description |
|---|---|
| `final_label` | Predicted class for the whole recording |
| `final_posterior` | Confidence for `final_label` (mean over the segments that voted for it) |
| `segment_labels` | Predicted class per segment, or `null` if the clip was classified as a whole |
| `segment_posteriors` | Confidence per segment, aligned with `segment_labels`, or `null` |

## Audio constraints

| Constraint | Value |
|---|---|
| Minimum duration | 1 second |
| Maximum duration | 5 minutes |
| Maximum segment duration | 10 seconds |
| Supported formats | `.wav`, `.flac`, `.mp3` |

## API docs

Interactive Swagger UI is available at `http://localhost:8000/docs` while the
container is running.

## Security note

The server has no authentication. Run it on a trusted network, or put it behind
a reverse proxy that handles authentication, before exposing it publicly.
