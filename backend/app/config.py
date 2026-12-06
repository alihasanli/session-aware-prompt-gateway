"""Loads settings from the environment and the JSON policy files."""
import json
import os
import shutil
import tempfile
import threading
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
CONFIG_DIR = BASE_DIR / "config"

load_dotenv(BASE_DIR / ".env")


# ------------------------------------------------------------ policy files
# The three JSON files are kept in memory and read at call time through the
# getters below, so the Settings page can change them without a restart.
# write_config() saves one file and calls reload(); both run under one lock.
FILES = {"policy": "policy.json", "dictionary": "dictionary.json", "quasi_identifiers": "quasi_identifiers.json"}
DEFAULTS_DIR = CONFIG_DIR / "defaults"   # copy of the original files, made on the first write

_lock = threading.Lock()
_current: dict[str, dict] = {}


def _load(path: Path) -> dict:
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def _reload_unlocked() -> None:
    # Build a fresh dict and swap it in one step: a request that already holds the
    # old dict keeps a consistent (old) view, the next call sees the new one.
    global _current
    _current = {section: _load(CONFIG_DIR / name) for section, name in FILES.items()}


def reload() -> None:
    """Re-reads the three JSON files from disk."""
    with _lock:
        _reload_unlocked()


def get_policy() -> dict:
    return _current["policy"]


def get_dictionary() -> dict:
    return _current["dictionary"]


def get_quasi_identifiers() -> dict:
    return _current["quasi_identifiers"]


def _atomic_write(path: Path, data: dict) -> None:
    _atomic_write_bytes(path, (json.dumps(data, indent=2, ensure_ascii=False) + "\n").encode("utf-8"))


def _atomic_write_bytes(path: Path, content: bytes) -> None:
    # Write a temp file in the same folder, then rename it over the old file, so a
    # crash never leaves a half-written policy behind.
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=path.stem + ".", suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(content)
        os.replace(tmp, path)
    except BaseException:
        if os.path.exists(tmp):
            os.remove(tmp)
        raise


def _backup_defaults() -> None:
    """On the first write, keep the original files in config/defaults/. Never overwritten."""
    if DEFAULTS_DIR.exists():
        return
    DEFAULTS_DIR.mkdir()
    for name in FILES.values():
        shutil.copyfile(CONFIG_DIR / name, DEFAULTS_DIR / name)


def write_config(updates: dict[str, dict]) -> None:
    """Saves one or more sections ({"policy": {...}, ...}) and reloads them."""
    with _lock:
        _backup_defaults()
        for section, data in updates.items():
            _atomic_write(CONFIG_DIR / FILES[section], data)
        _reload_unlocked()


def reset_config() -> None:
    """Restores the files saved in config/defaults/ (if nothing was ever saved, nothing changes)."""
    with _lock:
        if DEFAULTS_DIR.exists():
            for name in FILES.values():
                _atomic_write_bytes(CONFIG_DIR / name, (DEFAULTS_DIR / name).read_bytes())
        _reload_unlocked()


_reload_unlocked()

LLM_PROVIDER = os.getenv("LLM_PROVIDER", "gemini").strip().lower()
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "").strip()
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-flash-lite-latest").strip()
GEMINI_EMBED_MODEL = os.getenv("GEMINI_EMBED_MODEL", "gemini-embedding-001").strip()
# Free tier is limited per minute. Seconds to wait between two model calls.
GEMINI_MIN_INTERVAL = float(os.getenv("GEMINI_MIN_INTERVAL", "6.5"))
# Seconds to wait for one Gemini answer before giving up (the chat must not hang).
GEMINI_TIMEOUT = float(os.getenv("GEMINI_TIMEOUT", "20"))
CORS_ORIGINS = [o.strip() for o in os.getenv("CORS_ORIGINS", "*").split(",") if o.strip()]
SPACY_MODEL = os.getenv("SPACY_MODEL", "en_core_web_sm").strip()

# Prints the full pipeline (real prompt included) to the terminal. Turn off with 0.
GATEWAY_DEBUG_LOG = os.getenv("GATEWAY_DEBUG_LOG", "1").strip() not in ("0", "false", "no", "")

# Protects the Settings endpoints (PUT/POST). Empty = open demo mode. Never log it.
ADMIN_TOKEN = os.getenv("ADMIN_TOKEN", "").strip()
