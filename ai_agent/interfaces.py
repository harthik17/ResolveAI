"""
ResolveAI Phase 1 — Modular AI Service Interfaces (Python / Phase 2 Ready).
All outputs are explicitly labeled as Phase 1 demonstration placeholders.
"""
from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import List


@dataclass
class PredictionStub:
    value: str
    confidence: float
    is_demo_placeholder: bool = True
    note: str = "Phase 1 stub — real model to be integrated in Phase 2+"


class ComplaintClassifierInterface(ABC):
    @abstractmethod
    def classify(self, text: str) -> PredictionStub: ...


class EmotionDetectorInterface(ABC):
    @abstractmethod
    def detect(self, text: str) -> PredictionStub: ...


class PriorityPredictorInterface(ABC):
    @abstractmethod
    def predict(self, text: str) -> PredictionStub: ...


class ResolutionPredictorInterface(ABC):
    @abstractmethod
    def predict_hours(self, category: str, priority: str) -> PredictionStub: ...


class SatisfactionPredictorInterface(ABC):
    @abstractmethod
    def predict_csat(self, emotion: str) -> PredictionStub: ...


class RAGRetrieverInterface(ABC):
    @abstractmethod
    def retrieve(self, query: str, top_k: int = 3) -> List[dict]: ...


class LLMGeneratorInterface(ABC):
    @abstractmethod
    def generate(self, prompt: str, context_docs: List[dict], language: str = "en") -> str: ...


class CustomerMemoryInterface(ABC):
    @abstractmethod
    def get_summary(self, customer_id: int) -> List[dict]: ...


class VoiceRecognitionInterface(ABC):
    @abstractmethod
    def transcribe(self, audio_bytes: bytes, language: str = "en") -> str: ...


class AutonomousAgentInterface(ABC):
    @abstractmethod
    def plan_resolution(self, ticket_id: int) -> dict: ...
