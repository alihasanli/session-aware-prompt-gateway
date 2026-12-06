"""Session disclosure ledger (Algorithm 1 in the paper).

S_t = sum of the weights (bits) of the distinct quasi-identifiers revealed so far
k_t = N / 2^S_t   (estimated number of entities that still match)
k >= k_warn          -> send normally
k_block <= k < k_warn -> generalize the new quasi-identifiers
k < k_block          -> block the prompt
"""
from __future__ import annotations

import re
from dataclasses import dataclass

from .config import get_policy, get_quasi_identifiers
from .detection import Span


def _cats() -> dict:
    return get_quasi_identifiers()["categories"]


def detect_quasi_identifiers(text: str) -> list[Span]:
    spans: list[Span] = []
    for cat, cfg in _cats().items():
        for value in cfg.get("values", {}):
            for m in re.finditer(rf"(?i)(?<!\w){re.escape(value)}(?!\w)", text):
                spans.append(Span(m.start(), m.end(), m.group(0), "QI", "qi", category=cat))
        if "pattern" in cfg:
            for m in re.finditer(cfg["pattern"], text, flags=re.IGNORECASE):
                spans.append(Span(m.start(), m.end(), m.group(0), "QI", "qi", category=cat))
    return spans


def location_to_qi(span: Span) -> Span:
    """A location found by NER that is not in the list is still a city-level quasi-identifier."""
    return Span(span.start, span.end, span.text, "QI", "qi", category="city", extra={"from_ner": True})


def general_value(cat: str, value: str) -> str:
    cfg = _cats()[cat]
    for known, general in cfg.get("values", {}).items():
        if known.lower() == value.lower():
            return general
    return cfg.get("default_general", "something")


@dataclass
class Entry:
    category: str
    value: str
    weight: float
    generalized: bool
    sent_as: str


class Ledger:
    def __init__(self):
        # Thresholds are copied when the session starts: new settings apply to new sessions.
        cfg = get_policy()["ledger"]
        self.N = float(cfg["population_N"])
        self.k_warn = float(cfg["k_warn"])
        self.k_block = float(cfg["k_block"])
        self.revealed: dict[tuple[str, str], Entry] = {}

    @staticmethod
    def _key(span: Span) -> tuple[str, str]:
        return span.category, span.text.lower()

    def score(self) -> float:
        return sum(e.weight for e in self.revealed.values())

    def k_of(self, score: float) -> float:
        return self.N / (2 ** score)

    def status_of(self, k: float) -> str:
        if k < self.k_block:
            return "block"
        if k < self.k_warn:
            return "warn"
        return "ok"

    def evaluate(self, qis: list[Span]) -> dict:
        """Decide for one prompt. Does not change the ledger (see commit)."""
        cats = _cats()
        new = {}
        for s in qis:
            key = self._key(s)
            if key not in self.revealed and key not in new:
                new[key] = s
        score = self.score() + sum(cats[s.category]["weight_bits"] for s in new.values())
        k = self.k_of(score)
        status = self.status_of(k)

        replacements: dict[int, str] = {}  # span.start -> text to send
        plan: dict[tuple[str, str], Entry] = {}
        for s in qis:
            key = self._key(s)
            if key in self.revealed:
                e = self.revealed[key]
                if e.generalized:      # stay consistent with earlier turns
                    replacements[s.start] = e.sent_as
                continue
            if key in plan:
                if plan[key].generalized:
                    replacements[s.start] = plan[key].sent_as
                continue
            cfg = cats[s.category]
            if status == "warn":
                g = general_value(s.category, s.text)
                plan[key] = Entry(s.category, s.text, cfg["general_weight_bits"], True, g)
                replacements[s.start] = g
            else:
                plan[key] = Entry(s.category, s.text, cfg["weight_bits"], False, s.text)
        return {"score_before_bits": score, "k_before": k, "status": status,
                "replacements": replacements, "plan": plan}

    def commit(self, plan: dict) -> None:
        self.revealed.update(plan)

    def snapshot(self) -> dict:
        score = self.score()
        k = self.k_of(score)
        return {
            "score_bits": round(score, 2),
            "k": round(k, 2),
            "status": self.status_of(k),
            "N": self.N, "k_warn": self.k_warn, "k_block": self.k_block,
            "revealed": [
                {"category": e.category, "value": e.value, "sent_as": e.sent_as,
                 "weight_bits": e.weight, "generalized": e.generalized}
                for e in self.revealed.values()
            ],
        }
