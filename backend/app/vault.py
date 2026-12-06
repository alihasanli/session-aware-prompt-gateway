"""Pseudonym vault: maps real values to placeholders inside the organization and
restores them in the chatbot answer."""
from __future__ import annotations

import re

PREFIX = {"PERSON": "PERSON", "ORG": "ORG", "CLIENT": "CLIENT", "PROJECT": "PROJECT",
          "EMAIL": "EMAIL", "PHONE": "PHONE", "IP_ADDRESS": "IP"}
UNKNOWN_RE = re.compile(r"\b(" + "|".join(sorted(set(PREFIX.values()), key=len, reverse=True)) + r")_(\d+)\b")


class Vault:
    def __init__(self):
        self.by_value: dict[tuple[str, str], str] = {}
        self.by_placeholder: dict[str, str] = {}
        self.counters: dict[str, int] = {}

    def placeholder_for(self, label: str, value: str) -> str:
        key = (label, value.strip().lower())
        if key in self.by_value:
            return self.by_value[key]
        prefix = PREFIX.get(label, "ENTITY")
        self.counters[prefix] = self.counters.get(prefix, 0) + 1
        ph = f"{prefix}_{self.counters[prefix]}"
        self.by_value[key] = ph
        self.by_placeholder[ph] = value
        return ph

    def restore(self, text: str) -> dict:
        """Replace placeholders in an answer. Matching ignores case, spaces,
        underscores and hyphens, because the model does not always copy them exactly."""
        restored = text
        used = []
        for ph, value in sorted(self.by_placeholder.items(), key=lambda kv: -len(kv[0])):
            prefix, num = ph.rsplit("_", 1)
            pattern = re.compile(rf"(?i)\b{re.escape(prefix)}[\s_\-]?{num}\b")
            restored, n = pattern.subn(value.replace("\\", "\\\\"), restored)
            if n:
                used.append(ph)
        unknown = sorted(set(m.group(0) for m in UNKNOWN_RE.finditer(restored)))
        warnings = [f"The answer contains a placeholder that was never sent: {u}" for u in unknown]
        return {"text": restored, "restored_placeholders": used,
                "unknown_placeholders": unknown, "ok": not unknown, "warnings": warnings}

    def snapshot(self) -> list[dict]:
        """Shown only in the internal interface. The provider never receives this."""
        return [{"placeholder": ph, "value": v} for ph, v in self.by_placeholder.items()]
