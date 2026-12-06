"""Detection layer: regular expressions, named entity recognition and the
organization dictionary. Each detector returns spans; overlaps are resolved by
priority (dictionary > regex > quasi-identifier > NER), then by length."""
from __future__ import annotations

import re
from dataclasses import dataclass, field, asdict

from .config import SPACY_MODEL, get_dictionary

# Structured identifiers (email, keys, card numbers...) must stay whole, so they win
# over a dictionary word inside them (e.g. "acme" in "jane@acme.com").
STRUCTURED = {"EMAIL", "SECRET", "IBAN", "CREDIT_CARD", "ID_NUMBER", "IP_ADDRESS", "PHONE"}
PRIORITY = {"structured": 5, "dictionary": 4, "regex": 3, "qi": 2, "ner": 1}


def _priority(s: "Span") -> int:
    if s.source == "regex" and s.label in STRUCTURED:
        return PRIORITY["structured"]
    return PRIORITY[s.source]


@dataclass
class Span:
    start: int
    end: int
    text: str
    label: str          # e.g. PERSON, EMAIL, QI
    source: str         # dictionary | regex | ner | qi
    category: str = ""  # quasi-identifier category (only for QI spans)
    extra: dict = field(default_factory=dict)

    def to_dict(self) -> dict:
        return asdict(self)


# ---------------------------------------------------------------- regex layer
def _luhn_ok(number: str) -> bool:
    digits = [int(d) for d in number if d.isdigit()]
    if not 13 <= len(digits) <= 19:
        return False
    total, parity = 0, len(digits) % 2
    for i, d in enumerate(digits):
        if i % 2 == parity:
            d *= 2
            if d > 9:
                d -= 9
        total += d
    return total % 10 == 0


REGEX_PATTERNS: list[tuple[str, re.Pattern]] = [
    ("EMAIL", re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")),
    ("SECRET", re.compile(
        r"\b(?:sk-[A-Za-z0-9_-]{8,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}"
        r"|gh[pousr]_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}"
        r"|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,})")),
    ("SECRET", re.compile(r"(?i)\b(?:password|passwd|pwd|api[_ ]?key|token|secret)\s*(?:is|=|:)\s*(\S{4,})")),
    ("IBAN", re.compile(r"\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){3,7}(?:\s?[A-Z0-9]{1,3})?\b")),
    ("CREDIT_CARD", re.compile(r"\b(?:\d[ -]?){12,18}\d\b")),
    ("ID_NUMBER", re.compile(r"\b[1-9]\d{10}\b")),
    ("PHONE", re.compile(r"(?<![\w+])(?:\+\d{1,3}[\s-]?)?(?:\(?\d{2,4}\)?[\s-]){1,4}\d{2,4}(?!\w)")),
    ("IP_ADDRESS", re.compile(r"\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b")),
    ("MONEY", re.compile(
        r"(?i)(?:[$€£₺]\s?\d[\d.,]*\s?(?:k|m|bn|million|billion|thousand)?\b"
        r"|\b\d[\d.,]*\s?(?:k|m|bn|million|billion|thousand)?\s?(?:usd|eur|try|tl|gbp|dollars?|euros?|lira)\b)")),
]


def detect_regex(text: str) -> list[Span]:
    spans: list[Span] = []
    for label, pattern in REGEX_PATTERNS:
        for m in pattern.finditer(text):
            start, end = m.span()
            # "password is X": hide only the value
            if label == "SECRET" and m.lastindex:
                start, end = m.span(1)
            value = text[start:end]
            stripped = value.rstrip(".,;:!?)\"'")
            end -= len(value) - len(stripped)
            value = stripped
            if label == "CREDIT_CARD" and not _luhn_ok(value):
                continue
            if label == "PHONE":
                n = sum(c.isdigit() for c in value)
                if not (9 <= n <= 15 and (value.startswith("+") or n >= 10)):
                    continue
            spans.append(Span(start, end, value, label, "regex"))
    return spans


# ----------------------------------------------------------- dictionary layer
def detect_dictionary(text: str) -> list[Span]:
    spans: list[Span] = []
    for label, names in get_dictionary().items():
        if label.startswith("_"):
            continue
        for name in names:
            for m in re.finditer(rf"(?i)(?<!\w){re.escape(name)}(?!\w)", text):
                spans.append(Span(m.start(), m.end(), m.group(0), label, "dictionary"))
    return spans


# ------------------------------------------------------------------ NER layer
_nlp = None
_ner_error: str | None = None
NER_LABELS = {"PERSON": "PERSON", "ORG": "ORG", "GPE": "LOCATION", "LOC": "LOCATION", "MONEY": "MONEY"}


def ner_status() -> dict:
    _get_nlp()
    return {"available": _nlp is not None, "model": SPACY_MODEL, "error": _ner_error}


def _get_nlp():
    global _nlp, _ner_error
    if _nlp is None and _ner_error is None:
        try:
            import spacy
            _nlp = spacy.load(SPACY_MODEL, disable=["lemmatizer"])
        except Exception as exc:  # spaCy or model missing: keep working without NER
            _ner_error = f"{type(exc).__name__}: {exc}"
    return _nlp


PLACEHOLDER_RE = re.compile(r"\b[A-Z]+_\d+\b")


def detect_ner(text: str) -> list[Span]:
    nlp = _get_nlp()
    if nlp is None:
        return []
    spans: list[Span] = []
    for ent in nlp(text).ents:
        label = NER_LABELS.get(ent.label_)
        if not label:
            continue
        value = ent.text.strip()
        if len(value) < 2 or PLACEHOLDER_RE.fullmatch(value):
            continue
        start = ent.start_char + ent.text.find(value)
        spans.append(Span(start, start + len(value), value, label, "ner"))
    return spans


# -------------------------------------------------------------------- merging
def resolve_overlaps(spans: list[Span]) -> list[Span]:
    ordered = sorted(spans, key=lambda s: (-_priority(s), -(s.end - s.start), s.start))
    kept: list[Span] = []
    for s in ordered:
        if all(s.end <= k.start or s.start >= k.end for k in kept):
            kept.append(s)
    return sorted(kept, key=lambda s: s.start)
