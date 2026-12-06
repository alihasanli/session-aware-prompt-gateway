"""The gateway pipeline: detect -> policy -> ledger -> send -> restore."""
from __future__ import annotations

import time
import uuid
from dataclasses import dataclass, field

from .config import get_policy
from .detection import (Span, detect_dictionary, detect_ner, detect_regex,
                        resolve_overlaps)
from .ledger import Ledger, detect_quasi_identifiers, location_to_qi
from .llm import LLMError, get_client
from .logs import log_turn
from .vault import Vault


@dataclass
class Session:
    id: str = field(default_factory=lambda: uuid.uuid4().hex[:12])
    vault: Vault = field(default_factory=Vault)
    ledger: Ledger = field(default_factory=Ledger)
    history: list = field(default_factory=list)   # what the provider has seen
    turns: int = 0


SESSIONS: dict[str, Session] = {}


def new_session() -> Session:
    s = Session()
    SESSIONS[s.id] = s
    return s


def get_session(session_id: str | None) -> Session:
    if session_id and session_id in SESSIONS:
        return SESSIONS[session_id]
    return new_session()


def detect_all(text: str) -> list[Span]:
    ner = detect_ner(text)
    qis = detect_quasi_identifiers(text)
    # Locations found by NER are treated as city-level quasi-identifiers.
    qis += [location_to_qi(s) for s in ner if s.label == "LOCATION"]
    ner = [s for s in ner if s.label != "LOCATION"]
    return resolve_overlaps(detect_dictionary(text) + detect_regex(text) + qis + ner)


def sanitize(session: Session, message: str, commit: bool = True) -> dict:
    """Runs the gateway on one prompt without calling the model."""
    t0 = time.perf_counter()
    policy = get_policy()   # read once, so one prompt sees one consistent policy
    label_classes = policy["label_classes"]
    class_actions = policy["class_actions"]
    generalize_text = policy.get("generalize_text", {})
    spans = detect_all(message)

    findings = []
    restricted = []
    for s in spans:
        if s.label == "QI":
            findings.append({**s.to_dict(), "data_class": "Quasi-identifier", "action": "ledger", "sent_as": s.text})
            continue
        data_class = label_classes.get(s.label, "Confidential")
        action = class_actions.get(data_class, "pseudonymize")
        findings.append({**s.to_dict(), "data_class": data_class, "action": action, "sent_as": None})
        if action == "block":
            restricted.append(s.label)

    qi_spans = [s for s in spans if s.label == "QI"]
    decision = session.ledger.evaluate(qi_spans)

    result = {"status": "sent", "block_reason": None, "original": message,
              "ledger_decision": {"k_before": round(decision["k_before"], 2),
                                  "score_before_bits": round(decision["score_before_bits"], 2),
                                  "status": decision["status"]}}
    if restricted:
        result["status"] = "blocked"
        result["block_reason"] = ("The prompt contains restricted data ("
                                  + ", ".join(sorted(set(restricted))) + "). Remove it and try again.")
    elif decision["status"] == "block":
        result["status"] = "blocked"
        result["block_reason"] = ("Together with your earlier messages, this prompt would reveal enough "
                                  "details to identify a person or company (estimated k = "
                                  f"{decision['k_before']:.1f} < {session.ledger.k_block:g}).")

    sanitized = None
    if result["status"] == "sent":
        pieces, cursor = [], 0
        for f, s in zip(findings, spans):
            if s.label == "QI":
                out = decision["replacements"].get(s.start, s.text)
            elif f["action"] == "pseudonymize":
                out = session.vault.placeholder_for(s.label, s.text)
            elif f["action"] == "generalize":
                out = generalize_text.get(s.label, "[generalized]")
            else:
                out = s.text
            f["sent_as"] = out
            pieces.append(message[cursor:s.start])
            pieces.append(out)
            cursor = s.end
        pieces.append(message[cursor:])
        sanitized = "".join(pieces)
        if commit:
            session.ledger.commit(decision["plan"])

    result["sanitized"] = sanitized
    result["findings"] = findings
    result["gateway_ms"] = round((time.perf_counter() - t0) * 1000, 2)
    result["ledger"] = session.ledger.snapshot()
    return result


def chat(session: Session, message: str) -> dict:
    result = _chat(session, message)
    log_turn(result)
    return result


def _chat(session: Session, message: str) -> dict:
    result = sanitize(session, message)
    session.turns += 1
    result["session_id"] = session.id
    result["turn"] = session.turns
    result["answer_raw"] = None
    result["answer"] = None
    result["restore"] = None
    result["llm_ms"] = None
    result["error"] = None
    if result["status"] != "sent":
        return result

    client = get_client()
    history = session.history + [{"role": "user", "text": result["sanitized"]}]
    t0 = time.perf_counter()
    try:
        raw = client.generate(history)
    except LLMError as exc:
        result["status"] = "error"
        result["error"] = str(exc)
        return result
    result["llm_ms"] = round((time.perf_counter() - t0) * 1000, 1)
    session.history = history + [{"role": "assistant", "text": raw}]
    restore = session.vault.restore(raw)
    result["answer_raw"] = raw
    result["answer"] = restore["text"]
    result["restore"] = restore
    result["model"] = f"{client.name}:{client.model}"
    result["vault"] = session.vault.snapshot()
    return result
