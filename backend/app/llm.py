"""Chatbot clients. 'gemini' calls the Gemini API with the organization key.
'mock' needs no key and is used for offline demos and tests."""
from __future__ import annotations

import hashlib
import math
import re
import threading
import time

import httpx

from . import config

API = "https://generativelanguage.googleapis.com/v1beta"


class LLMError(RuntimeError):
    pass


class GeminiClient:
    name = "gemini"

    def __init__(self):
        if not config.GEMINI_API_KEY:
            raise LLMError("GEMINI_API_KEY is not set. Put it in backend/.env or use LLM_PROVIDER=mock.")
        self.model = config.GEMINI_MODEL
        self.embed_model = config.GEMINI_EMBED_MODEL
        self.client = httpx.Client(headers={"x-goog-api-key": config.GEMINI_API_KEY})
        self._lock = threading.Lock()
        self._last = 0.0

    def _wait_turn(self):
        # Keeps us under the free tier requests-per-minute limit.
        with self._lock:
            gap = config.GEMINI_MIN_INTERVAL - (time.monotonic() - self._last)
            if gap > 0:
                time.sleep(gap)
            self._last = time.monotonic()

    # The chat interface should fail fast; the evaluation script raises both values.
    max_attempts = 2
    timeout = config.GEMINI_TIMEOUT  # seconds per request

    def _post(self, url: str, body: dict) -> dict:
        delay = 5.0
        for attempt in range(self.max_attempts):
            self._wait_turn()
            print(f"[gemini] POST {url.split('/models/')[-1]} (attempt {attempt + 1})", flush=True)
            try:
                r = self.client.post(url, json=body, timeout=httpx.Timeout(self.timeout, connect=10.0))
            except httpx.TimeoutException:
                print(f"[gemini] timeout after {self.timeout:g} s", flush=True)
                raise LLMError(f"Gemini did not answer within {self.timeout:g} s (model {self.model} may be overloaded). Try again or set another GEMINI_MODEL.")
            except httpx.HTTPError as exc:
                raise LLMError(f"Could not reach the Gemini API: {type(exc).__name__}: {exc}")
            if r.status_code == 200:
                return r.json()
            print(f"[gemini] HTTP {r.status_code}: {r.text[:500]}", flush=True)
            if r.status_code in (429, 500, 503) and attempt < self.max_attempts - 1:
                time.sleep(delay)
                delay *= 2
                continue
            try:
                reason = r.json()["error"]["message"]
            except Exception:
                reason = r.text[:400]
            raise LLMError(f"Gemini API error {r.status_code} (model {self.model}): {reason}")
        raise LLMError("Gemini API kept refusing the request.")

    def generate(self, history: list[dict]) -> str:
        contents = [{"role": "model" if m["role"] == "assistant" else "user",
                     "parts": [{"text": m["text"]}]} for m in history]
        data = self._post(f"{API}/models/{self.model}:generateContent", {"contents": contents})
        try:
            parts = data["candidates"][0]["content"]["parts"]
            return "".join(p.get("text", "") for p in parts).strip()
        except (KeyError, IndexError):
            raise LLMError(f"Unexpected Gemini answer: {str(data)[:400]}")

    def embed(self, texts: list[str]) -> list[list[float]]:
        body = {"requests": [{"model": f"models/{self.embed_model}",
                              "content": {"parts": [{"text": t[:8000]}]}} for t in texts]}
        data = self._post(f"{API}/models/{self.embed_model}:batchEmbedContents", body)
        return [e["values"] for e in data["embeddings"]]


class MockClient:
    """Offline stand-in. Repeats the placeholders it receives, like a real model would."""
    name = "mock"
    model = "mock"

    def generate(self, history: list[dict]) -> str:
        last = history[-1]["text"]
        return f"Sure. Here is a short draft based on your request:\n\n\"{last}\"\n\nLet me know if you want changes."

    def embed(self, texts: list[str]) -> list[list[float]]:
        vecs = []
        for t in texts:
            v = [0.0] * 256
            for w in re.findall(r"\w+", t.lower()):
                v[int(hashlib.md5(w.encode()).hexdigest(), 16) % 256] += 1
            n = math.sqrt(sum(x * x for x in v)) or 1.0
            vecs.append([x / n for x in v])
        return vecs


_client = None


def get_client():
    global _client
    if _client is None:
        _client = MockClient() if config.LLM_PROVIDER == "mock" else GeminiClient()
    return _client


def cosine(a: list[float], b: list[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a)) or 1.0
    nb = math.sqrt(sum(y * y for y in b)) or 1.0
    return dot / (na * nb)
