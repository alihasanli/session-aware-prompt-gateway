"""Evaluation of the Session-Aware Prompt Gateway.

Usage (from the backend folder):
    python eval/run_eval.py            # full run, calls Gemini (about 15 minutes on the free tier)
    python eval/run_eval.py --no-llm   # only detection, latency and ledger (no API calls)

Writes eval/results/results.json, results.md and per_prompt.csv.
"""
from __future__ import annotations

import argparse
import csv
import json
import statistics
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app.detection import ner_status  # noqa: E402
from app.gateway import new_session, sanitize  # noqa: E402
from app.llm import cosine, get_client  # noqa: E402

OUT = ROOT / "eval" / "results"


def locate(text: str, needle: str) -> tuple[int, int]:
    i = text.find(needle)
    return i, i + len(needle)


def overlaps(a: tuple[int, int], b: tuple[int, int]) -> bool:
    return a[0] < b[1] and b[0] < a[1]


def detection_eval(prompts: list[dict], reps: int) -> tuple[dict, list[dict]]:
    tp_gold = fn = tp_pred = fp = label_ok = 0
    status_ok = 0
    leaks = 0
    gold_total = 0
    times = []
    rows = []
    for p in prompts:
        r = None
        for _ in range(reps):
            r = sanitize(new_session(), p["text"], commit=False)
            times.append(r["gateway_ms"])
        preds = [(f["start"], f["end"], f["label"]) for f in r["findings"]]
        golds = [(*locate(p["text"], g["text"]), g["label"], g["text"]) for g in p["gold"]]
        gold_total += len(golds)
        missed = []
        for gs, ge, gl, gt in golds:
            hit = [pl for ps, pe, pl in preds if overlaps((ps, pe), (gs, ge))]
            if hit:
                tp_gold += 1
                label_ok += gl in hit
            else:
                fn += 1
                missed.append(gt)
        false_pos = []
        for ps, pe, pl in preds:
            if any(overlaps((ps, pe), (gs, ge)) for gs, ge, _, _ in golds):
                tp_pred += 1
            else:
                fp += 1
                false_pos.append(f"{p['text'][ps:pe]} ({pl})")
        status_ok += r["status"] == p["expect"]
        leaked = []
        if r["status"] == "sent":
            low = r["sanitized"].lower()
            leaked = [g["text"] for g in p["gold"] if g["text"].lower() in low and g["label"] != "QI"]
            leaks += len(leaked)
        rows.append({"id": p["id"], "task": p["task"], "expected": p["expect"], "status": r["status"],
                     "original": p["text"], "sanitized": r["sanitized"] or "",
                     "missed": "; ".join(missed), "false_positives": "; ".join(false_pos),
                     "leaked": "; ".join(leaked), "gateway_ms": r["gateway_ms"]})
    precision = tp_pred / (tp_pred + fp) if tp_pred + fp else 1.0
    recall = tp_gold / gold_total if gold_total else 1.0
    times_sorted = sorted(times)
    metrics = {
        "prompts": len(prompts),
        "gold_items": gold_total,
        "precision": round(precision, 3),
        "recall": round(recall, 3),
        "f1": round(2 * precision * recall / (precision + recall), 3) if precision + recall else 0.0,
        "label_accuracy_on_detected": round(label_ok / tp_gold, 3) if tp_gold else None,
        "false_positives": fp,
        "missed_items": fn,
        "expected_status_accuracy": round(status_ok / len(prompts), 3),
        "residual_leaks_in_sent_prompts": leaks,
        "gateway_ms_mean": round(statistics.mean(times), 2),
        "gateway_ms_median": round(statistics.median(times), 2),
        "gateway_ms_p95": round(times_sorted[int(0.95 * (len(times_sorted) - 1))], 2),
    }
    return metrics, rows


def ledger_eval(sessions: list[dict]) -> list[dict]:
    out = []
    for sdef in sessions:
        s = new_session()
        turns = []
        for i, text in enumerate(sdef["turns"], 1):
            r = sanitize(s, text)
            d = r["ledger_decision"]
            action = "blocked" if r["status"] == "blocked" else ("generalized" if d["status"] == "warn" else "sent")
            turns.append({"turn": i, "k_before": d["k_before"], "decision": action,
                          "sent": r["sanitized"], "k_after": r["ledger"]["k"]})
        first = lambda a: next((t["turn"] for t in turns if t["decision"] == a), None)  # noqa: E731
        out.append({"session": sdef["name"], "first_generalized_turn": first("generalized"),
                    "first_blocked_turn": first("blocked"), "turns": turns})
    return out


def llm_eval(prompts: list[dict], rows: list[dict], limit: int | None) -> dict:
    client = get_client()
    if hasattr(client, "max_attempts"):
        client.max_attempts = 5
        client.timeout = 60.0
    by_id = {r["id"]: r for r in rows}
    changed, unchanged, restore_ok, restore_n = [], [], 0, 0
    done = 0
    todo = [p for p in prompts if by_id[p["id"]]["status"] == "sent"]
    if limit:
        todo = todo[:limit]
    skipped = []
    for p in todo:
        session = new_session()
        r = sanitize(session, p["text"])
        row = by_id[p["id"]]
        try:
            a_orig = client.generate([{"role": "user", "text": p["text"]}])
            a_san = client.generate([{"role": "user", "text": r["sanitized"]}])
            rest = session.vault.restore(a_san)
            e1, e2 = client.embed([a_orig, rest["text"]])
        except Exception as exc:  # one failed prompt must not lose the whole run
            row["llm_error"] = str(exc)[:300]
            skipped.append(p["id"])
            print(f"  SKIPPED {p['id']}: {str(exc)[:200]}", flush=True)
            continue
        sim = cosine(e1, e2)
        row.update({"similarity": round(sim, 4), "answer_original": a_orig,
                    "answer_sanitized_raw": a_san, "answer_restored": rest["text"],
                    "restore_ok": rest["ok"]})
        if r["sanitized"] != p["text"]:
            changed.append(sim)
            if session.vault.by_placeholder:
                restore_n += 1
                restore_ok += rest["ok"]
        else:
            unchanged.append(sim)
        done += 1
        print(f"  [{done}/{len(todo)}] {p['id']} similarity={sim:.3f}", flush=True)
    return {
        "model": f"{client.name}:{client.model}",
        "sent_prompts_evaluated": done,
        "skipped_prompts": skipped,
        "utility_similarity_changed_mean": round(statistics.mean(changed), 3) if changed else None,
        "utility_similarity_changed_n": len(changed),
        "baseline_similarity_unchanged_mean": round(statistics.mean(unchanged), 3) if unchanged else None,
        "baseline_similarity_unchanged_n": len(unchanged),
        "restoration_success_rate": round(restore_ok / restore_n, 3) if restore_n else None,
        "restoration_n": restore_n,
    }


def write_md(res: dict) -> str:
    d = res["detection"]
    lines = ["# SAPG evaluation results", "", f"Run at: {res['run_at']}", "",
             "| Metric | Value |", "|---|---|",
             f"| Number of test prompts | {d['prompts']} ({d['gold_items']} labelled sensitive items) |",
             f"| Detection precision | {d['precision']} |",
             f"| Detection recall | {d['recall']} |",
             f"| Expected block/send decision correct | {d['expected_status_accuracy']} |",
             f"| Residual leaks in sent prompts | {d['residual_leaks_in_sent_prompts']} |",
             f"| Gateway time per prompt, mean / median / p95 (ms) | {d['gateway_ms_mean']} / {d['gateway_ms_median']} / {d['gateway_ms_p95']} |"]
    if res.get("llm"):
        l = res["llm"]
        lines += [f"| Utility, similarity on changed prompts | {l['utility_similarity_changed_mean']} (n={l['utility_similarity_changed_n']}) |",
                  f"| Baseline, similarity on unchanged prompts | {l['baseline_similarity_unchanged_mean']} (n={l['baseline_similarity_unchanged_n']}) |",
                  f"| Successful restoration rate | {l['restoration_success_rate']} (n={l['restoration_n']}) |",
                  f"| Model | {l['model']} |"]
    lines += ["", "## Ledger", ""]
    for s in res["ledger"]:
        lines.append(f"**{s['session']}**: first generalized turn = {s['first_generalized_turn']}, "
                     f"first blocked turn = {s['first_blocked_turn']}")
        for t in s["turns"]:
            lines.append(f"- turn {t['turn']}: k before = {t['k_before']}, decision = {t['decision']}")
        lines.append("")
    return "\n".join(lines)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-llm", action="store_true", help="skip the Gemini calls")
    ap.add_argument("--limit", type=int, default=None, help="only the first N sent prompts for the LLM part")
    ap.add_argument("--reps", type=int, default=3, help="repetitions per prompt for timing")
    args = ap.parse_args()

    data = json.loads((ROOT / "eval" / "dataset.json").read_text(encoding="utf-8"))
    status = ner_status()
    print("NER:", status)
    if not status["available"]:
        print("WARNING: spaCy model not loaded, NER is off. Run: python -m spacy download en_core_web_sm")

    res = {"run_at": time.strftime("%Y-%m-%d %H:%M:%S"), "ner": status}
    print("Detection and latency...")
    res["detection"], rows = detection_eval(data["prompts"], args.reps)
    print(json.dumps(res["detection"], indent=2))
    print("Ledger sessions...")
    res["ledger"] = ledger_eval(data["sessions"])
    for s in res["ledger"]:
        print(f"  {s['session']}: generalized at {s['first_generalized_turn']}, blocked at {s['first_blocked_turn']}")
    if not args.no_llm:
        print("Model calls (this respects the free tier limit, please wait)...")
        res["llm"] = llm_eval(data["prompts"], rows, args.limit)
        print(json.dumps(res["llm"], indent=2))

    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "results.json").write_text(json.dumps(res, indent=2, ensure_ascii=False), encoding="utf-8")
    (OUT / "results.md").write_text(write_md(res), encoding="utf-8")
    keys = sorted({k for r in rows for k in r})
    with open(OUT / "per_prompt.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=keys)
        w.writeheader()
        w.writerows(rows)
    print(f"Saved to {OUT}")


if __name__ == "__main__":
    main()
