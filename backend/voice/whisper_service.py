"""
ResolveAI Phase 4 — Quantized Speech-to-Text Service (faster-whisper).
Optimized for Windows Intel Core i7 / 16 GB RAM CPU inference using int8 quantization.
Zero customer audio retention: uploaded bytes are processed via ephemeral temp files and deleted immediately.
"""
from __future__ import annotations

import os
import tempfile
from dataclasses import dataclass
from typing import Optional

SUPPORTED_LANGS = {"en", "te", "hi", "ta", "es", "fr", "de"}


@dataclass
class TranscriptionResult:
    text: str
    detected_language: str
    language_probability: float
    duration_seconds: float
    audio_retained: bool = False


class WhisperVoiceService:
    """Lazy-loading quantized faster-whisper wrapper."""

    def __init__(
        self,
        model_size: Optional[str] = None,
        compute_type: str = "int8",
        device: str = "cpu",
    ) -> None:
        self.model_size = model_size or os.getenv("WHISPER_MODEL_SIZE", "small")
        self.compute_type = os.getenv("WHISPER_COMPUTE_TYPE", compute_type)
        self.device = os.getenv("WHISPER_DEVICE", device)
        self._model = None

    def _load_model(self):
        if self._model is None:
            from faster_whisper import WhisperModel  # type: ignore

            self._model = WhisperModel(
                self.model_size,
                device=self.device,
                compute_type=self.compute_type,
                cpu_threads=max(2, (os.cpu_count() or 4) // 2),
            )
        return self._model

    def transcribe_bytes(
        self,
        audio_bytes: bytes,
        suffix: str = ".webm",
        language_hint: Optional[str] = None,
    ) -> TranscriptionResult:
        hint = language_hint if language_hint in SUPPORTED_LANGS else None
        model = self._load_model()
        tmp_path = None
        try:
            with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
                tmp.write(audio_bytes)
                tmp_path = tmp.name

            segments, info = model.transcribe(
                tmp_path,
                language=hint,
                beam_size=1,
                vad_filter=True,
            )
            text = " ".join(seg.text.strip() for seg in segments).strip()
            detected = info.language if info.language in SUPPORTED_LANGS else "en"
            return TranscriptionResult(
                text=text,
                detected_language=detected,
                language_probability=round(float(info.language_probability), 4),
                duration_seconds=round(float(info.duration), 2),
                audio_retained=False,
            )
        finally:
            if tmp_path and os.path.exists(tmp_path):
                os.remove(tmp_path)
