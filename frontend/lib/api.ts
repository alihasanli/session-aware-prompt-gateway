export const API_URL = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000").replace(/\/$/, "");

export type Finding = {
  start: number;
  end: number;
  text: string;
  label: string;
  source: "dictionary" | "regex" | "ner" | "qi";
  category: string;
  data_class: string;
  action: "allow" | "pseudonymize" | "generalize" | "block" | "ledger";
  sent_as: string | null;
};

export type Revealed = {
  category: string;
  value: string;
  sent_as: string;
  weight_bits: number;
  generalized: boolean;
};

export type LedgerState = {
  score_bits: number;
  k: number;
  status: "ok" | "warn" | "block";
  N: number;
  k_warn: number;
  k_block: number;
  revealed: Revealed[];
};

export type ChatResult = {
  session_id: string;
  turn: number;
  status: "sent" | "blocked";
  block_reason: string | null;
  original: string;
  sanitized: string | null;
  findings: Finding[];
  gateway_ms: number;
  llm_ms: number | null;
  ledger: LedgerState;
  ledger_decision: { k_before: number; score_before_bits: number; status: string };
  answer_raw: string | null;
  answer: string | null;
  restore: { ok: boolean; warnings: string[]; restored_placeholders: string[] } | null;
  vault?: { placeholder: string; value: string }[];
  model?: string;
};

export type Health = {
  ok: boolean;
  provider: string;
  model: string;
  key_set: boolean;
  ner: { available: boolean; model: string; error: string | null };
  settings_protected?: boolean;
};

// ---------------------------------------------------------------- settings
export type DataClass = "Public" | "Internal" | "Confidential" | "Restricted";

export type QICategory = {
  weight_bits: number;
  general_weight_bits: number;
  default_general: string;
  values?: Record<string, string>;
  pattern?: string; // read-only in the UI
};

export type LedgerConfig = { population_N: number; k_warn: number; k_block: number; _comment?: string };

export type PolicyConfig = {
  _comment?: string;
  class_actions: Record<DataClass, string>;
  label_classes: Record<string, DataClass>;
  generalize_text: Record<string, string>;
  ledger: LedgerConfig;
};

export type QIConfig = { _comment?: string; categories: Record<string, QICategory> };

export type Settings = {
  dictionary: Record<string, string[] | string>; // "_comment" is a string
  policy: PolicyConfig;
  quasi_identifiers: QIConfig;
  labels: string[];
  builtin_labels: string[];
  classes: DataClass[];
  class_actions: Record<DataClass, string>;
  applies_to: string;
  protected: boolean;
};

// Safety net: the backend already gives up on Gemini after ~20 s per attempt,
// so a request that takes longer than this means the backend itself is stuck.
const TIMEOUT_MS = 90_000;

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "TimeoutError")
      throw new Error(`The gateway did not answer within ${TIMEOUT_MS / 1000} s.`);
    throw new Error(`Cannot reach the gateway at ${API_URL}.`);
  }
  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`;
    try {
      const body = await res.json();
      if (body?.detail) detail = typeof body.detail === "string" ? body.detail : JSON.stringify(body.detail);
    } catch {}
    throw new Error(detail);
  }
  return res.json() as Promise<T>;
}

function adminHeaders(token: string): HeadersInit {
  return token ? { "X-Admin-Token": token } : {};
}

export const api = {
  health: () => call<Health>("/api/health"),
  newSession: () => call<{ session_id: string; ledger: LedgerState }>("/api/sessions", { method: "POST" }),
  reset: (id: string) => call<{ session_id: string; ledger: LedgerState }>(`/api/sessions/${id}/reset`, { method: "POST" }),
  chat: (session_id: string | null, message: string) =>
    call<ChatResult>("/api/chat", { method: "POST", body: JSON.stringify({ session_id, message }) }),

  settings: () => call<Settings>("/api/settings"),
  saveDictionary: (labels: Record<string, string[]>, token: string) =>
    call<Settings>("/api/settings/dictionary", { method: "PUT", headers: adminHeaders(token), body: JSON.stringify({ labels }) }),
  savePolicy: (policy: Omit<PolicyConfig, "_comment">, token: string) =>
    call<Settings>("/api/settings/policy", { method: "PUT", headers: adminHeaders(token), body: JSON.stringify(policy) }),
  saveQuasiIdentifiers: (qi: QIConfig, token: string) =>
    call<Settings>("/api/settings/quasi-identifiers", { method: "PUT", headers: adminHeaders(token), body: JSON.stringify(qi) }),
  resetSettings: (token: string) =>
    call<Settings>("/api/settings/reset", { method: "POST", headers: adminHeaders(token) }),
};
