import io
from pathlib import Path
from typing import Any

import librosa
from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile

from ..config import get_float_env, get_int_env
from ..services.inference_service import inference_on_wav

router = APIRouter(prefix="/inference", tags=["Inference"])

ALLOWED_EXTENSIONS = {".wav", ".flac", ".mp3"}
MIN_DURATION = 1.0
MAX_DURATION = 300.0
MAX_SEGMENT_DURATION = 10.0
# The rate the model was trained at. Uploads are resampled to it (from .env).
MODEL_SAMPLE_RATE = get_int_env("SAMPLE_RATE", 16000)
DEFAULT_SEGMENT_DURATION = get_float_env("SEGMENT_DURATION", 3.0)


def get_model(request: Request):
    return request.app.state.model


@router.post("/")
async def inference(
    model=Depends(get_model),
    path: UploadFile = File(...),
    segment_duration: float = Form(DEFAULT_SEGMENT_DURATION),
) -> dict[str, Any]:
    suffix = Path(path.filename or "").suffix.lower()
    if suffix not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported file format {suffix}. Allowed: {ALLOWED_EXTENSIONS}",
        )

    if segment_duration <= 0 or segment_duration > MAX_SEGMENT_DURATION:
        raise HTTPException(
            status_code=400, detail=f"segment_duration must be > 0 and <= {MAX_SEGMENT_DURATION} seconds."
        )

    try:
        try:
            # Decode exactly as training does: resample to the model's sample
            # rate and downmix to mono, whatever the uploaded file's format.
            audio_waveform, _ = librosa.load(io.BytesIO(await path.read()), sr=MODEL_SAMPLE_RATE, mono=True)
        except Exception as err:
            raise HTTPException(
                status_code=400,
                detail="Could not read audio file. File may be corrupted or unsupported.",
            ) from err

        duration = len(audio_waveform) / MODEL_SAMPLE_RATE

        if duration < MIN_DURATION:
            raise HTTPException(status_code=400, detail="Audio must be at least 1 second long.")

        if duration > MAX_DURATION:
            raise HTTPException(status_code=400, detail="Audio must be less than 5 minutes.")

        # Clips shorter than one segment are classified as a whole.
        result = inference_on_wav(
            model=model,
            segment_duration=segment_duration,
            audio_waveform=audio_waveform,
            sample_rate=MODEL_SAMPLE_RATE,
        )

        return {"result": result}

    finally:
        await path.close()
