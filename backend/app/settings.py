"""Settings page: validates edits to the three policy files and saves them.

Only the existing configuration becomes editable. Detection, the ledger formula
and the restoration rules are not touched. Every check raises SettingsError with
a message that names the field, which the API returns as HTTP 422.
"""
from __future__ import annotations

import copy
import re
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator

from . import config
from .detection import NER_LABELS, REGEX_PATTERNS

CLASSES = ["Public", "Internal", "Confidential", "Restricted"]
CLASS_ACTIONS = {"Public": "allow", "Internal": "generalize", "Confidential": "pseudonymize", "Restricted": "block"}
LABEL_RE = re.compile(r"^[A-Z][A-Z_]{0,29}$")
RESERVED_LABELS = {"QI", "LOCATION"}
MAX_ENTRIES = 200
MAX_LEN = 100


class SettingsError(ValueError):
    pass


# ------------------------------------------------------------------ labels
def builtin_labels() -> list[str]:
    """Labels produced by the regex and NER detectors (fixed in code)."""
    out: list[str] = []
    for label in [v for v in NER_LABELS.values() if v != "LOCATION"] + [l for l, _ in REGEX_PATTERNS]:
        if label not in out:
            out.append(label)
    return out


def dictionary_labels(dictionary: dict) -> list[str]:
    return [k for k in dictionary if not k.startswith("_")]


def known_labels(policy: dict | None = None, dictionary: dict | None = None) -> list[str]:
    policy = policy or config.get_policy()
    dictionary = dictionary or config.get_dictionary()
    labels = [l for l in policy["label_classes"]]
    for l in builtin_labels() + dictionary_labels(dictionary):
        if l not in labels:
            labels.append(l)
    allowed = set(builtin_labels()) | set(dictionary_labels(dictionary))
    return [l for l in labels if l in allowed]


# ------------------------------------------------------------ string checks
def clean_text(value: str) -> str:
    if not isinstance(value, str):
        raise ValueError("must be a string")
    value = value.strip()
    if not value:
        raise ValueError("must not be empty")
    if len(value) > MAX_LEN:
        raise ValueError(f"must be at most {MAX_LEN} characters")
    return value


def clean_list(values: list[str]) -> list[str]:
    if len(values) > MAX_ENTRIES:
        raise ValueError(f"at most {MAX_ENTRIES} entries are allowed")
    out, seen = [], set()
    for i, v in enumerate(values):
        try:
            v = clean_text(v)
        except ValueError as exc:
            raise ValueError(f"entry {i + 1}: {exc}")
        if v.lower() in seen:
            raise ValueError(f"duplicate entry '{v}'")
        seen.add(v.lower())
        out.append(v)
    return out


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


# --------------------------------------------------------------- dictionary
class DictionaryIn(Strict):
    labels: dict[str, list[str]]

    @field_validator("labels")
    @classmethod
    def check(cls, labels: dict[str, list[str]]) -> dict[str, list[str]]:
        if len(labels) > 30:
            raise ValueError("at most 30 labels are allowed")
        out = {}
        for label, names in labels.items():
            if not LABEL_RE.match(label) or label in RESERVED_LABELS:
                raise ValueError(f"'{label}' is not a valid label (uppercase letters and underscore only)")
            if label in builtin_labels():
                raise ValueError(f"'{label}' is already detected by the regex/NER layer")
            try:
                out[label] = clean_list(names)
            except ValueError as exc:
                raise ValueError(f"{label}: {exc}")
        return out


# ------------------------------------------------------------------- policy
class LedgerIn(Strict):
    population_N: int = Field(ge=2)
    k_warn: float
    k_block: float

    @model_validator(mode="after")
    def order(self):
        if not 1 <= self.k_block:
            raise ValueError("k_block must be at least 1")
        if not self.k_block < self.k_warn:
            raise ValueError("k_block must be smaller than k_warn")
        if not self.k_warn < self.population_N:
            raise ValueError("k_warn must be smaller than population_N")
        return self


class PolicyIn(Strict):
    label_classes: dict[str, Literal["Public", "Internal", "Confidential", "Restricted"]]
    class_actions: dict[str, str] | None = None
    generalize_text: dict[str, str] = {}
    ledger: LedgerIn

    @field_validator("class_actions")
    @classmethod
    def fixed_actions(cls, v):
        if v is not None and v != CLASS_ACTIONS:
            raise ValueError("the class -> action mapping is fixed and can not be changed")
        return v

    @field_validator("generalize_text")
    @classmethod
    def texts(cls, v: dict[str, str]) -> dict[str, str]:
        out = {}
        for label, text in v.items():
            try:
                out[label] = clean_text(text)
            except ValueError as exc:
                raise ValueError(f"{label}: {exc}")
        return out


# -------------------------------------------------------- quasi-identifiers
class CategoryIn(Strict):
    weight_bits: float = Field(ge=0, le=30)
    general_weight_bits: float = Field(ge=0, le=30)
    default_general: str
    values: dict[str, str] | None = None
    pattern: str | None = None

    @field_validator("default_general")
    @classmethod
    def text(cls, v: str) -> str:
        return clean_text(v)

    @field_validator("values")
    @classmethod
    def value_map(cls, v: dict[str, str] | None):
        if v is None:
            return v
        keys = clean_list(list(v.keys()))
        out = {}
        for key, (raw_key, general) in zip(keys, v.items()):
            try:
                out[key] = clean_text(general)
            except ValueError as exc:
                raise ValueError(f"generalized value of '{key}': {exc}")
        return out

    @model_validator(mode="after")
    def weights(self):
        if self.general_weight_bits > self.weight_bits:
            raise ValueError("general_weight_bits must not be larger than weight_bits")
        return self


class QuasiIdentifiersIn(Strict):
    categories: dict[str, CategoryIn]


# ---------------------------------------------------------------- helpers
def _strip_comments(data):
    """The UI may send back the '_comment' keys it received; they are not user input."""
    if isinstance(data, dict):
        return {k: _strip_comments(v) for k, v in data.items() if k != "_comment"}
    return data


def _format(exc: ValidationError, section: str) -> str:
    parts = []
    for err in exc.errors():
        loc = ".".join(str(x) for x in err["loc"] if x != "labels")
        msg = err["msg"].removeprefix("Value error, ")
        if err["type"] == "extra_forbidden":
            msg = "unknown field"
        parts.append(f"{section}.{loc}: {msg}" if loc else f"{section}: {msg}")
    return "; ".join(parts)


def _validate(model, data, section: str):
    if not isinstance(data, dict):
        raise SettingsError(f"{section}: expected a JSON object")
    try:
        return model.model_validate(_strip_comments(data))
    except ValidationError as exc:
        raise SettingsError(_format(exc, section))


def _sync_policy(policy: dict, dictionary: dict) -> dict:
    """New dictionary labels get a policy entry (Confidential); labels that no longer exist are dropped."""
    policy = copy.deepcopy(policy)
    allowed = set(builtin_labels()) | set(dictionary_labels(dictionary))
    classes = {l: c for l, c in policy["label_classes"].items() if l in allowed}
    for label in dictionary_labels(dictionary):
        classes.setdefault(label, "Confidential")
    policy["label_classes"] = classes
    policy["generalize_text"] = {l: t for l, t in policy.get("generalize_text", {}).items() if l in allowed}
    return policy


# ------------------------------------------------------------ public API
def snapshot() -> dict:
    return {
        "dictionary": config.get_dictionary(),
        "policy": config.get_policy(),
        "quasi_identifiers": config.get_quasi_identifiers(),
        "labels": known_labels(),
        "builtin_labels": builtin_labels(),
        "classes": CLASSES,
        "class_actions": CLASS_ACTIONS,
        "applies_to": "new sessions",   # ledger thresholds; dictionary/policy/weights apply to the next message
        "protected": bool(config.ADMIN_TOKEN),
    }


def save_dictionary(data: dict) -> None:
    labels = data.get("labels", data) if isinstance(data, dict) else data
    body = _validate(DictionaryIn, {"labels": labels} if isinstance(labels, dict) else labels, "dictionary")
    current = config.get_dictionary()
    new = {"_comment": current["_comment"]} if "_comment" in current else {}
    new.update(body.labels)
    config.write_config({"dictionary": new, "policy": _sync_policy(config.get_policy(), new)})


def save_policy(data: dict) -> None:
    body = _validate(PolicyIn, data, "policy")
    labels = set(known_labels())
    for field_name, mapping in (("label_classes", body.label_classes), ("generalize_text", body.generalize_text)):
        unknown = sorted(set(mapping) - labels)
        if unknown:
            raise SettingsError(f"policy.{field_name}: unknown label {', '.join(unknown)}")
    current = config.get_policy()
    new = copy.deepcopy(current)
    new["class_actions"] = dict(CLASS_ACTIONS)
    new["label_classes"] = {l: body.label_classes.get(l, current["label_classes"].get(l, "Confidential"))
                            for l in known_labels()}
    new["generalize_text"] = body.generalize_text
    ledger_comment = current.get("ledger", {}).get("_comment")
    new["ledger"] = ({"_comment": ledger_comment} if ledger_comment else {}) | {
        "population_N": body.ledger.population_N,
        "k_warn": _num(body.ledger.k_warn),
        "k_block": _num(body.ledger.k_block),
    }
    config.write_config({"policy": new})


def save_quasi_identifiers(data: dict) -> None:
    body = _validate(QuasiIdentifiersIn, data, "quasi_identifiers")
    current = config.get_quasi_identifiers()
    cur_cats = current["categories"]
    if set(body.categories) != set(cur_cats):
        raise SettingsError("quasi_identifiers.categories: categories can not be added or removed, "
                            f"expected {', '.join(cur_cats)}")
    new_cats = {}
    for name, old in cur_cats.items():
        cat = body.categories[name]
        where = f"quasi_identifiers.categories.{name}"
        if "pattern" in old:
            if cat.pattern is not None and cat.pattern != old["pattern"]:
                raise SettingsError(f"{where}.pattern: regular expressions can not be edited from the UI")
            if cat.values is not None:
                raise SettingsError(f"{where}.values: this category uses a pattern, not a value list")
        elif cat.values is None:
            raise SettingsError(f"{where}.values: required for this category")
        elif cat.pattern is not None:
            raise SettingsError(f"{where}.pattern: this category has no pattern")
        item = {"weight_bits": _num(cat.weight_bits), "general_weight_bits": _num(cat.general_weight_bits)}
        if "pattern" in old:
            item["pattern"] = old["pattern"]
        else:
            item["values"] = cat.values
        item["default_general"] = cat.default_general
        new_cats[name] = item
    new = {"_comment": current["_comment"]} if "_comment" in current else {}
    new["categories"] = new_cats
    config.write_config({"quasi_identifiers": new})


def reset() -> None:
    config.reset_config()


def _num(x: float):
    """Keep 6 instead of 6.0 in the JSON files."""
    return int(x) if float(x).is_integer() else x
