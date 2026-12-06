"""Two kinds of logs.

1. Debug log (terminal): shows the full pipeline for each message. Only for
   development and demos, because it prints the real prompt. Turn it off with
   GATEWAY_DEBUG_LOG=0 in backend/.env.
2. Audit log (logs/audit.jsonl): always on. As described in the paper it keeps
   no raw text, only SHA-256 hashes, labels, actions and the ledger decision.
"""
from __future__ import annotations

import hashlib
import json
import time

from . import config

AUDIT_FILE = config.BASE_DIR / "logs" / "audit.jsonl"


def _h(text: str | None) -> str | None:
    return hashlib.sha256(text.encode("utf-8")).hexdigest() if text is not None else None


def _short(text: str | None, n: int = 700) -> str:
    if text is None:
        return "-"
    text = text.replace("\n", " / ")
    return text if len(text) <= n else text[:n] + " ..."


def debug_print(r: dict) -> None:
    if not config.GATEWAY_DEBUG_LOG:
        return
    line = "-" * 70
    out = [line, f"turn {r.get('turn')} | session {r.get('session_id')} | status {r['status'].upper()}", line,
           f"USER INPUT : {_short(r['original'])}"]
    if r["findings"]:
        out.append("FOUND      :")
        for f in r["findings"]:
            what = f["category"] if f["label"] == "QI" else f["label"]
            out.append(f"   - {f['text']!r:<28} {what:<12} by {f['source']:<10} -> {f['action']:<12} sent as {f['sent_as']!r}")
    else:
        out.append("FOUND      : nothing")
    d = r["ledger_decision"]
    out.append(f"LEDGER     : k before = {d['k_before']} ({d['status']}), S = {d['score_before_bits']} bits, "
               f"k after = {r['ledger']['k']}")
    if r["status"] == "blocked":
        out.append(f"BLOCKED    : {r['block_reason']}")
    else:
        out.append(f"SENT TO LLM: {_short(r['sanitized'])}")
        out.append(f"LLM RAW    : {_short(r.get('answer_raw'))}")
        out.append(f"RESTORED   : {_short(r.get('answer'))}")
        if r.get("restore") and not r["restore"]["ok"]:
            out.append(f"WARNING    : {r['restore']['warnings']}")
    out.append(f"TIME       : gateway {r['gateway_ms']} ms, model {r.get('llm_ms')} ms")
    if r.get("error"):
        out.append(f"ERROR      : {r['error']}")
    print("\n".join(out), flush=True)


def audit(r: dict) -> None:
    entry = {
        "time": time.strftime("%Y-%m-%dT%H:%M:%S"),
        "session": r.get("session_id"),
        "turn": r.get("turn"),
        "status": r["status"],
        "input_sha256": _h(r["original"]),
        "sent_sha256": _h(r.get("sanitized")),
        "findings": [{"label": f["category"] if f["label"] == "QI" else f["label"],
                      "source": f["source"], "action": f["action"]} for f in r["findings"]],
        "ledger_k_before": r["ledger_decision"]["k_before"],
        "ledger_decision": r["ledger_decision"]["status"],
        "gateway_ms": r["gateway_ms"],
        "llm_ms": r.get("llm_ms"),
        "restore_ok": (r.get("restore") or {}).get("ok"),
    }
    AUDIT_FILE.parent.mkdir(exist_ok=True)
    with open(AUDIT_FILE, "a", encoding="utf-8") as f:
        f.write(json.dumps(entry, ensure_ascii=False) + "\n")


def audit_event(event: str, **fields) -> None:
    """Non-chat events (e.g. settings_changed). Only names, never the values."""
    entry = {"time": time.strftime("%Y-%m-%dT%H:%M:%S"), "event": event, **fields}
    try:
        AUDIT_FILE.parent.mkdir(exist_ok=True)
        with open(AUDIT_FILE, "a", encoding="utf-8") as f:
            f.write(json.dumps(entry, ensure_ascii=False) + "\n")
    except OSError as exc:
        print(f"[audit] could not write audit log: {exc}", flush=True)


def log_turn(r: dict) -> None:
    debug_print(r)
    try:
        audit(r)
    except OSError as exc:
        print(f"[audit] could not write audit log: {exc}", flush=True)
