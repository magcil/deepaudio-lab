import json
from typing import Any

import numpy as np

from ..config import CLASS_MAPPING_PATH


def _json_safe(value: Any) -> Any:
    """Convert numpy scalars/arrays (which deepaudiox may return) to plain Python values."""
    if isinstance(value, dict):
        return {k: _json_safe(v) for k, v in value.items()}
    if isinstance(value, list | tuple):
        return [_json_safe(v) for v in value]
    if isinstance(value, np.ndarray):
        return value.tolist()
    if isinstance(value, np.generic):
        return value.item()
    return value


def inference_on_wav(
    model,
    segment_duration: float,
    audio_waveform: np.ndarray,
    sample_rate: int,
) -> dict[str, Any]:
    """Classify a mono waveform that is already at the model's sample rate.

    Returns:
        dict: ``final_label``, ``final_posterior`` and, when the clip is longer
        than one segment, per-segment ``segment_labels`` / ``segment_posteriors``.
    """
    with open(CLASS_MAPPING_PATH, encoding="utf-8") as f:
        class_mapping = json.load(f)

    result = model.inference_on_waveform(
        x=audio_waveform,
        sample_rate=sample_rate,
        class_mapping=class_mapping,
        segment_duration=segment_duration,
        batch_size=4,
    )
    return _json_safe(result)
