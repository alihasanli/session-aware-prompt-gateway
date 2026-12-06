"""HTTP API of the Session-Aware Prompt Gateway."""
import secrets

from fastapi import Body, Depends, FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from . import config
from . import settings
from .detection import ner_status
from .gateway import SESSIONS, chat, get_session, new_session
from .logs import audit_event

app = FastAPI(title="Session-Aware Prompt Gateway", version="1.0")
app.add_middleware(CORSMiddleware, allow_origins=config.CORS_ORIGINS,
                   allow_methods=["*"], allow_headers=["*"])


@app.on_event("startup")
def warm_up():
    ner_status()  # loads the spaCy model once, so the first request is not slow


class ChatIn(BaseModel):
    session_id: str | None = None
    message: str = Field(min_length=1, max_length=8000)


@app.get("/api/health")
def health():
    return {"ok": True, "provider": config.LLM_PROVIDER, "model": config.GEMINI_MODEL
            if config.LLM_PROVIDER == "gemini" else "mock", "key_set": bool(config.GEMINI_API_KEY),
            "ner": ner_status(), "settings_protected": bool(config.ADMIN_TOKEN)}


@app.get("/api/config")
def get_config():
    return {"policy": config.get_policy(), "dictionary": config.get_dictionary(),
            "quasi_identifiers": {c: {"weight_bits": v["weight_bits"],
                                      "general_weight_bits": v["general_weight_bits"]}
                                  for c, v in config.get_quasi_identifiers()["categories"].items()}}


@app.post("/api/sessions")
def create_session():
    s = new_session()
    return {"session_id": s.id, "ledger": s.ledger.snapshot()}


@app.post("/api/sessions/{session_id}/reset")
def reset_session(session_id: str):
    SESSIONS.pop(session_id, None)
    s = new_session()
    return {"session_id": s.id, "ledger": s.ledger.snapshot()}


@app.post("/api/chat")
def post_chat(body: ChatIn):
    session = get_session(body.session_id)
    result = chat(session, body.message)
    if result["status"] == "error":
        raise HTTPException(status_code=502, detail=result["error"])
    return result


# ------------------------------------------------------------------ settings
def require_admin(x_admin_token: str | None = Header(default=None)):
    """If ADMIN_TOKEN is set, changes need the X-Admin-Token header. Empty = demo mode."""
    if config.ADMIN_TOKEN and not secrets.compare_digest(x_admin_token or "", config.ADMIN_TOKEN):
        raise HTTPException(status_code=401, detail="Admin token missing or wrong.")


def _apply(section: str, save, body) -> dict:
    try:
        save(body)
    except settings.SettingsError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    audit_event("settings_changed", section=section)
    return settings.snapshot()


@app.get("/api/settings")
def get_settings():
    return settings.snapshot()


@app.put("/api/settings/dictionary", dependencies=[Depends(require_admin)])
def put_dictionary(body: dict = Body(...)):
    return _apply("dictionary", settings.save_dictionary, body)


@app.put("/api/settings/policy", dependencies=[Depends(require_admin)])
def put_policy(body: dict = Body(...)):
    return _apply("policy", settings.save_policy, body)


@app.put("/api/settings/quasi-identifiers", dependencies=[Depends(require_admin)])
def put_quasi_identifiers(body: dict = Body(...)):
    return _apply("quasi_identifiers", settings.save_quasi_identifiers, body)


@app.post("/api/settings/reset", dependencies=[Depends(require_admin)])
def reset_settings():
    settings.reset()
    audit_event("settings_changed", section="reset")
    return settings.snapshot()
