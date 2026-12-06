<div align="center">

# 🛡️ Session-Aware Prompt Gateway (SAPG)

**A privacy gateway that sits between employees and a third-party chatbot.**<br>
It finds sensitive data in every prompt, replaces or blocks it according to the organization's policy,
and tracks how much a whole conversation reveals, not just a single message.

![Python](https://img.shields.io/badge/Python-3.10%E2%80%933.12-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-backend-009688?logo=fastapi&logoColor=white)
![spaCy](https://img.shields.io/badge/spaCy-NER-09A3D5?logo=spacy&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-14-000000?logo=nextdotjs&logoColor=white)
![Tailwind](https://img.shields.io/badge/shadcn%2Fui-Tailwind-06B6D4?logo=tailwindcss&logoColor=white)
![Gemini](https://img.shields.io/badge/LLM-Gemini%20free%20tier-8E75B2?logo=googlegemini&logoColor=white)

BLG 558E Security & Privacy · Term project · Istanbul Technical University

<img src="docs/screenshots/chat.png" alt="SAPG chat: names are replaced with placeholders before the prompt reaches the chatbot" width="900">

</div>

---

## Contents

- [The problem](#the-problem)
- [How it works](#how-it-works)
- [The session disclosure ledger](#the-session-disclosure-ledger)
- [Interface](#interface)
- [Quick start](#quick-start)
- [Configuration](#configuration)
- [Settings page and API](#settings-page-and-api)
- [Evaluation](#evaluation)
- [Project structure](#project-structure)
- [Deploying the frontend on Vercel](#deploying-the-frontend-on-vercel)
- [Privacy of the gateway itself](#privacy-of-the-gateway-itself)
- [Limitations](#limitations)

---

## The problem

Employees paste emails, customer names, budgets and sometimes API keys into public chatbots. Classic DLP tools check one message at a time, but a conversation can leak an identity **piece by piece**:

> *"We are in Istanbul."* → *"We build a fintech product."* → *"We are 12 people."* → *"We were founded in 2019."*

No single message is sensitive. Together they can point to one company. SAPG handles both cases:

| | What it catches | How |
|---|---|---|
| **Direct identifiers** | names, clients, projects, emails, phones, keys, IBANs, card numbers | detection + per-label policy |
| **Quasi-identifiers** | city, sector, team size, role, founding year | a per-session ledger that estimates how many entities still match |

---

## How it works

```mermaid
flowchart LR
    U([Employee]) -->|prompt| D

    subgraph GW [SAPG gateway, inside the organization]
        direction LR
        D[1. Detect<br><sub>regex · spaCy NER · dictionary</sub>]
        P[2. Policy<br><sub>label → class → action</sub>]
        L[3. Ledger<br><sub>S, k = N / 2^S</sub>]
        V[(Pseudonym<br>vault)]
        R[5. Restore<br><sub>placeholders → real values</sub>]
        D --> P --> L
        P -. PERSON_1 ↔ John Doe .-> V
        V -.-> R
    end

    L -->|4. sanitized prompt| C[[Third-party chatbot<br>Gemini API]]
    C -->|answer with placeholders| R
    R -->|restored answer| U
    L -->|blocked| X([Not sent])
```

### 1. Detect

Three detectors run on every prompt, and their results are merged (overlaps are resolved so one piece of text gets one label).

| Detector | Labels | Notes |
|---|---|---|
| **Regular expressions** | `EMAIL`, `SECRET`, `IBAN`, `CREDIT_CARD`, `ID_NUMBER`, `PHONE`, `IP_ADDRESS`, `MONEY` | `SECRET` covers API keys (`sk-…`, `AKIA…`, `AIza…`, `ghp_…`, Slack tokens), JWTs and `password = …` style values |
| **spaCy NER** (`en_core_web_sm`) | `PERSON`, `ORG`, `MONEY`, locations | a location becomes a *city* quasi-identifier for the ledger |
| **Organization dictionary** | `CLIENT`, `PROJECT`, any custom label | names a general model can not know, e.g. *Acme*, *Falcon*; case-insensitive, on word boundaries |

### 2. Apply the policy

Every label belongs to a **data class**, and every class has a fixed **action** (`backend/config/policy.json`):

| Data class | Action | Default labels | Example |
|---|---|---|---|
| Public | `allow` | none | sent unchanged |
| Internal | `generalize` | `MONEY` | `2M USD` → `an internal amount` |
| Confidential | `pseudonymize` | `PERSON`, `ORG`, `CLIENT`, `PROJECT`, `EMAIL`, `PHONE`, `IP_ADDRESS` | `John Doe` → `PERSON_1` |
| Restricted | `block` | `SECRET`, `ID_NUMBER`, `IBAN`, `CREDIT_CARD` | the prompt is not sent |

Placeholders are stable within a session: the same person is always `PERSON_1`, so the chatbot can still follow the conversation.

### 3. Update the ledger

Quasi-identifiers are scored, see [the next section](#the-session-disclosure-ledger).

### 4. Send

Only the sanitized prompt (and the sanitized history of the session) leaves the organization. Calls go through the Gemini REST API with a minimum pause between calls to stay inside the free tier, a timeout and a retry on `429/500/503`.

### 5. Restore

The answer comes back with placeholders. The gateway puts the real values back from the vault and warns if the model invented a placeholder that was never sent (e.g. `PERSON_7`).

---

## The session disclosure ledger

*(Algorithm 1 in the paper.)* Each quasi-identifier category has a weight in bits: how much it narrows down the population.

$$S_t = \sum_{\text{distinct revealed QIs}} w_i \qquad\qquad k_t = \frac{N}{2^{S_t}}$$

`k` is the estimated number of entities that still match everything this session has revealed. Before a prompt is sent, the gateway computes `k` **including the new quasi-identifiers in that prompt**:

| Condition | Decision |
|---|---|
| `k ≥ k_warn` | send normally |
| `k_block ≤ k < k_warn` | send, but **generalize** the new quasi-identifiers (`Istanbul` → `Turkey`) |
| `k < k_block` | **block** the prompt |

Defaults: `N = 1,000,000`, `k_warn = 50`, `k_block = 5`.

| Category | Weight | Generalized weight | Example |
|---|---|---|---|
| city | 6 bits | 2 bits | `Istanbul` → `Turkey` |
| sector | 4 bits | 1 bit | `fintech` → `technology` |
| team size | 4 bits | 1 bit | `12 people` → `several people` |
| founding year | 4 bits | 1 bit | `founded in 2019` → `founded some years ago` |
| role | 3 bits | 1 bit | `backend lead` → `team member` |

**Worked example**, one session (output of the real gateway):

| Turn | Prompt | New QI bits | `k` | Decision | Sent as |
|---|---|---|---|---|---|
| 1 | *Our team works in Istanbul and we build a fintech product.* | 6 + 4 | 976.6 | send | unchanged |
| 2 | *We are 12 people.* | 4 | 61.0 | send | unchanged |
| 3 | *I am the backend lead.* | 3 → `k` would be 7.6 < 50 | 30.5 | **generalize** | *I am the team member.* (1 bit) |
| 4 | *We were founded in 2019.* | 4 → `k` would be 1.9 < 5 | 30.5 | **block** | nothing |

Each prompt on its own is harmless. The ledger stops the conversation when, together, they would narrow the company down to fewer than 5 candidates.

---

## Interface

| Chat | Pipeline log | Settings |
|---|---|---|
| <img src="docs/screenshots/chat.png" alt="Chat view" width="300"> | <img src="docs/screenshots/pipeline-log.png" alt="Pipeline log" width="300"> | <img src="docs/screenshots/settings.png" alt="Settings page" width="300"> |
| Highlights what was found and shows exactly what the chatbot received. The side panel shows `k`, the revealed quasi-identifiers and the vault. | Every message step by step: input → detection table → policy → ledger → what was sent → raw answer → restored answer. Exportable as JSON. | Edit the dictionary, data classes, ledger thresholds and quasi-identifier weights without restarting. |

The interface is responsive. Below 1024 px the session panel opens as a drawer from the header.

---

## Quick start

### Requirements

- Python 3.10, 3.11 or 3.12
- Node.js 18.17 or newer
- A free [Gemini API key](https://aistudio.google.com/apikey) (optional: the **mock** mode needs no key and no internet)

### 1. Backend

```bat
cd backend
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
python -m spacy download en_core_web_sm
copy .env.example .env
```

Put your key in `GEMINI_API_KEY` in `backend\.env` (this file is in `.gitignore`, never commit it). Then:

```bat
uvicorn app.main:app --port 8000
```

Check http://localhost:8000/api/health.

> **No key?** Set `LLM_PROVIDER=mock` in `backend\.env`. The mock model echoes the prompt it received, which is enough to demo the whole pipeline offline.

<details>
<summary>macOS / Linux</summary>

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python -m spacy download en_core_web_sm
cp .env.example .env
uvicorn app.main:app --port 8000
```
</details>

### 2. Frontend

```bat
cd frontend
copy .env.example .env.local
npm install
npm run dev
```

Open http://localhost:3000.

### 3. Try it

| Prompt | What happens |
|---|---|
| `Draft an email to John Doe at Acme about the Falcon budget of 2M USD.` | `PERSON_1`, `CLIENT_1`, `PROJECT_1`, `an internal amount` are sent; the answer is restored |
| `Our team works in Istanbul and we build a fintech product.` | two quasi-identifiers, `k ≈ 976.6` |
| then `We are 12 people.` → `I am the backend lead.` → `We were founded in 2019.` | `k` falls: sent, generalized (`team member`), blocked |
| `Our config has api_key = sk-test-4f9a8b7c6d5e4f3a2b1c` | blocked, nothing is sent |

---

## Configuration

All backend settings live in `backend/.env` (see `backend/.env.example`):

| Variable | Default | Meaning |
|---|---|---|
| `LLM_PROVIDER` | `gemini` | `gemini` or `mock` |
| `GEMINI_API_KEY` | | your key, never commit it |
| `GEMINI_MODEL` | `gemini-flash-lite-latest` | chat model |
| `GEMINI_EMBED_MODEL` | `gemini-embedding-001` | used by the evaluation (utility) |
| `GEMINI_MIN_INTERVAL` | `6.5` | seconds between two model calls (free tier) |
| `GEMINI_TIMEOUT` | `20` | seconds to wait for one answer |
| `CORS_ORIGINS` | `*` | allowed frontend origins, comma-separated |
| `SPACY_MODEL` | `en_core_web_sm` | NER model |
| `GATEWAY_DEBUG_LOG` | `1` | print the full pipeline in the terminal (development only, it shows the real prompt) |
| `ADMIN_TOKEN` | empty | protects the Settings endpoints; empty = open demo mode |

The frontend needs one variable, `NEXT_PUBLIC_API_URL` (default `http://localhost:8000`).

The policy itself is in three JSON files in `backend/config/`:

| File | Content |
|---|---|
| `policy.json` | label → data class, class → action, generalization texts, ledger `N`, `k_warn`, `k_block` |
| `dictionary.json` | organization names per label (`CLIENT`, `PROJECT`, …) |
| `quasi_identifiers.json` | categories, weights in bits, generalized values |

---

## Settings page and API

The Settings tab edits the three JSON files from the browser. Every change is validated on the server (invalid input returns `422` with the field name, and the files stay unchanged).

**How a change is applied without a restart**

1. The three files are loaded once into one in-memory snapshot. The code reads them at call time through `get_policy()`, `get_dictionary()` and `get_quasi_identifiers()`.
2. On save, under a lock, the gateway backs up the original files once to `config/defaults/`, writes the new file atomically (temp file + `os.replace`) and swaps in a fresh snapshot.
3. A prompt that is already running keeps the old, consistent snapshot. The next prompt sees the new one.
4. The ledger copies `N`, `k_warn` and `k_block` when a session starts, so new thresholds apply to **new sessions**. "Reset to defaults" copies the backup back.

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/health` | status, model, NER, `settings_protected` |
| `POST` | `/api/sessions` | new session |
| `POST` | `/api/sessions/{id}/reset` | clear a session |
| `POST` | `/api/chat` | send one prompt through the gateway |
| `GET` | `/api/config` | current policy (read-only) |
| `GET` | `/api/settings` | everything the Settings page needs |
| `PUT` | `/api/settings/dictionary` | 🔒 save the dictionary |
| `PUT` | `/api/settings/policy` | 🔒 save data classes and ledger |
| `PUT` | `/api/settings/quasi-identifiers` | 🔒 save weights and values |
| `POST` | `/api/settings/reset` | 🔒 restore the original files |

🔒 = requires the `X-Admin-Token` header when `ADMIN_TOKEN` is set. Every change is written to the audit log as `settings_changed` (section name only, never the values).

---

## Evaluation

```bat
cd backend
.venv\Scripts\activate
python eval\run_eval.py            &:: full run, ~110 Gemini calls, about 15 min on the free tier
python eval\run_eval.py --no-llm   &:: detection, latency and ledger only, no API calls
```

The test set `backend/eval/dataset.json` has **42 synthetic prompts with 52 hand-labelled sensitive items** (emails, summaries, code, messages with names, clients, keys, IBANs, quasi-identifiers, and harmless controls). It is generated by `eval/build_dataset.py`. All data is fictional.

**Detection** (numbers for Table I of the paper; identical in the `--no-llm` and the full run):

| Metric | Value |
|---|---|
| Detection precision | **0.862** |
| Detection recall | **0.962** |
| F1 | **0.909** |
| Correct send / block decision | **100 %** |
| Residual leaks in sent prompts | 2 |
| Gateway time per prompt (mean / median / p95) | 6.3 / 6.0 / 9.1 ms |

**Ledger, scripted sessions:**

| Session | First generalized turn | First blocked turn |
|---|---|---|
| Company profile (city → sector → size → year → …) | 4 | 5 |
| Personal profile | 3 | never |
| Harmless control | never | never |

**Utility and restoration** (full run with `gemini-flash-lite-latest` and `gemini-embedding-001`, all 36 sent prompts, none skipped):

| Metric | Value | n |
|---|---|---|
| Utility: similarity on prompts the gateway changed | **0.902** | 24 |
| Baseline: similarity on unchanged prompts | 0.959 | 12 |
| Successful restoration | **100 %** | 24 |

- **Utility** is the cosine similarity of Gemini embeddings between the answer to the original prompt and the restored answer to the sanitized prompt.
- **Baseline** is the same similarity for prompts the gateway did not change. Two answers to the same prompt are never identical, so this is the noise level to compare utility with.
- **Restoration** counts answers where every placeholder was put back and the model invented no unknown placeholder.

The lowest similarities (≈ 0.74) come from false positives on harmless questions: *"Compare Python and Java…"* was sent as *"ORG_1 and PERSON_1…"*, and *"Amazon S3"* became `ORG_1`, so the model could not know what was asked. A generalized amount (*"3.5 million euros"* → *"an internal amount"*) also lowers similarity, because the model can not see the real value.

Outputs in `backend/eval/results/`: `results.md` (the table), `results.json` (all numbers), `per_prompt.csv` (every prompt, what was sent, what was missed).

---

## Project structure

```
sapg/
├── backend/
│   ├── app/
│   │   ├── main.py          # FastAPI routes
│   │   ├── gateway.py       # the pipeline: detect → policy → ledger → send → restore
│   │   ├── detection.py     # regex, spaCy NER, dictionary
│   │   ├── ledger.py        # session disclosure ledger (Algorithm 1)
│   │   ├── vault.py         # placeholders ↔ real values
│   │   ├── llm.py           # Gemini client (rate limit, timeout, retry) and mock
│   │   ├── settings.py      # validation and saving for the Settings page
│   │   ├── config.py        # .env, in-memory policy snapshot, atomic writes, reload
│   │   └── logs.py          # terminal debug log and hashed audit log
│   ├── config/              # policy.json · dictionary.json · quasi_identifiers.json
│   ├── eval/                # dataset, evaluation script, results
│   ├── requirements.txt
│   └── .env.example
├── frontend/
│   ├── app/
│   │   ├── page.tsx         # chat, session panel, tabs
│   │   ├── PipelineLog.tsx  # step-by-step log
│   │   └── SettingsPage.tsx # policy editor
│   ├── components/ui/       # shadcn/ui components
│   └── lib/api.ts           # typed API client
└── docs/screenshots/
```

---

## Deploying the frontend on Vercel

1. Import this repository in Vercel and set **Root Directory** to `frontend`. Vercel builds only that folder; the backend is never deployed.
2. Add the environment variable `NEXT_PUBLIC_API_URL`.
   - Only you use it: `http://localhost:8000` (your browser talks to your local backend; Chrome may ask for local network access).
   - Others use it: expose the backend with a tunnel (`cloudflared tunnel --url http://localhost:8000` or `ngrok http 8000`) and use that URL. **Set `ADMIN_TOKEN`** in this case.
3. In `backend/.env`, add your Vercel URL to `CORS_ORIGINS` and restart the backend.

*Optional:* to skip deployments when only the backend changes, set **Ignored Build Step** to `git diff HEAD^ HEAD --quiet -- .`

---

## Privacy of the gateway itself

- **The vault never leaves the organization.** The chatbot sees only placeholders and generalized values.
- **The audit log stores no raw text.** `backend/logs/audit.jsonl` keeps SHA-256 hashes of the input and of what was sent, plus labels, actions and the ledger decision.
- **The terminal debug log** prints real prompts for demos; turn it off with `GATEWAY_DEBUG_LOG=0`.
- **Secrets stay out of git.** `backend/.env`, `logs/` and `frontend/.env.local` are ignored. The admin token is only kept in React state, never in local storage.

## Limitations

- The small spaCy model misses some names and finds a few false positives (see precision above); the dictionary covers names the organization knows.
- Quasi-identifier weights are fixed estimates, not learned from a real population.
- English prompts only.
- Sessions live in memory: restarting the backend clears them.
- This is a research prototype, not a production DLP system.

---

<div align="center">
<sub>BLG 558E Security &amp; Privacy · Istanbul Technical University · all data in this repository is synthetic</sub>
</div>
