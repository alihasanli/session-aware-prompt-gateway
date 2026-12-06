"use client";

import { useEffect, useState } from "react";
import { ArrowRight, KeyRound, Loader2, Plus, RotateCcw, Save, TriangleAlert, X } from "lucide-react";
import { api, DataClass, Settings } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

// ------------------------------------------------------------------ types
type Section = "dictionary" | "classes" | "ledger" | "qi";
type DictDraft = Record<string, string[]>;
type ClassesDraft = { label_classes: Record<string, DataClass>; generalize_text: Record<string, string> };
type LedgerDraft = { population_N: string; k_warn: string; k_block: string };
type CatDraft = { weight_bits: string; general_weight_bits: string; default_general: string; values?: [string, string][]; pattern?: string };
type QIDraft = Record<string, CatDraft>;

const LABEL_RE = /^[A-Z][A-Z_]{0,29}$/;
const MAX_LEN = 100;
const MAX_ENTRIES = 200;
const DEFAULT_GENERAL: Record<string, string> = { MONEY: "an internal amount" };
const EXAMPLES: Record<string, string> = {
  PERSON: "Jane Doe", ORG: "Google", EMAIL: "jane@acme.com", PHONE: "+90 532 123 45 67", IP_ADDRESS: "10.0.0.12",
  MONEY: "2M USD", SECRET: "sk-…, password is …", ID_NUMBER: "11-digit TC no.", IBAN: "TR33 0006 1005 …",
  CREDIT_CARD: "4111 1111 1111 1111",
};
const ACTION_VARIANT: Record<string, "allow" | "generalize" | "pseudonymize" | "block"> = {
  allow: "allow", generalize: "generalize", pseudonymize: "pseudonymize", block: "block",
};
const SELECT_CLS =
  "h-9 w-full cursor-pointer rounded-md border border-input bg-card px-2 text-base shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring md:text-sm";

// -------------------------------------------------------- drafts <-> server
function dictDraft(s: Settings): DictDraft {
  const out: DictDraft = {};
  Object.entries(s.dictionary).forEach(([k, v]) => { if (!k.startsWith("_") && Array.isArray(v)) out[k] = [...v]; });
  return out;
}
function classesDraft(s: Settings): ClassesDraft {
  const label_classes: Record<string, DataClass> = {};
  s.labels.forEach((l) => { label_classes[l] = s.policy.label_classes[l] || "Confidential"; });
  return { label_classes, generalize_text: { ...s.policy.generalize_text } };
}
function ledgerDraft(s: Settings): LedgerDraft {
  const l = s.policy.ledger;
  return { population_N: String(l.population_N), k_warn: String(l.k_warn), k_block: String(l.k_block) };
}
function qiDraft(s: Settings): QIDraft {
  const out: QIDraft = {};
  Object.entries(s.quasi_identifiers.categories).forEach(([name, c]) => {
    out[name] = {
      weight_bits: String(c.weight_bits), general_weight_bits: String(c.general_weight_bits), default_general: c.default_general,
      ...(c.values ? { values: Object.entries(c.values) } : {}), ...(c.pattern ? { pattern: c.pattern } : {}),
    };
  });
  return out;
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// --------------------------------------------------------------- validation
function num(v: string): number | null {
  return v.trim() === "" || isNaN(Number(v)) ? null : Number(v);
}

function ledgerErrors(d: LedgerDraft): Partial<Record<keyof LedgerDraft, string>> {
  const e: Partial<Record<keyof LedgerDraft, string>> = {};
  const N = num(d.population_N), w = num(d.k_warn), b = num(d.k_block);
  if (N === null || !Number.isInteger(N) || N < 2) e.population_N = "Must be a whole number ≥ 2.";
  if (b === null || b < 1) e.k_block = "Must be a number ≥ 1.";
  if (w === null) e.k_warn = "Must be a number.";
  if (!e.k_block && w !== null && b !== null && b >= w) e.k_block = "Must be smaller than k_warn.";
  if (!e.k_warn && !e.population_N && w !== null && N !== null && w >= N) e.k_warn = "Must be smaller than N.";
  return e;
}

function catErrors(c: CatDraft): string[] {
  const e: string[] = [];
  const w = num(c.weight_bits), g = num(c.general_weight_bits);
  if (w === null || w < 0 || w > 30) e.push("Weight must be between 0 and 30.");
  if (g === null || g < 0 || g > 30) e.push("Generalized weight must be between 0 and 30.");
  if (w !== null && g !== null && g > w) e.push("Generalized weight must not be larger than the weight.");
  if (!c.default_general.trim()) e.push("Default generalized text must not be empty.");
  if (c.values) {
    const seen = new Set<string>();
    c.values.forEach(([k, v], i) => {
      if (!k.trim() || !v.trim()) e.push(`Row ${i + 1}: value and generalized value must not be empty.`);
      if (k.trim().length > MAX_LEN || v.trim().length > MAX_LEN) e.push(`Row ${i + 1}: at most ${MAX_LEN} characters.`);
      if (seen.has(k.trim().toLowerCase())) e.push(`Duplicate value "${k.trim()}".`);
      seen.add(k.trim().toLowerCase());
    });
  }
  return e;
}

// ------------------------------------------------------------- UI pieces
function SectionCard({ title, description, dirty, error, saving, canSave, onSave, onDiscard, children }: {
  title: string; description: React.ReactNode; dirty: boolean; error: string | null; saving: boolean; canSave: boolean;
  onSave: () => void; onDiscard: () => void; children: React.ReactNode;
}) {
  return (
    <Card>
      <CardHeader className="p-4 pb-4 sm:p-6 sm:pb-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">{title}</CardTitle>
          {dirty && <Badge variant="warn">Unsaved changes</Badge>}
        </div>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="p-4 pt-0 sm:p-6 sm:pt-0">
        {children}
        {error && (
          <div role="alert" className="mt-4 flex items-start gap-2 rounded-md border border-block/40 bg-block/10 px-3 py-2 text-sm text-block">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /> <span className="[overflow-wrap:anywhere]">{error}</span>
          </div>
        )}
        <div className="mt-4 flex flex-wrap justify-end gap-2 border-t pt-4">
          <Button variant="ghost" size="sm" onClick={onDiscard} disabled={!dirty || saving} className="cursor-pointer">Discard</Button>
          <Button size="sm" onClick={onSave} disabled={!dirty || !canSave || saving} className="cursor-pointer">
            {saving ? <Loader2 className="animate-spin" aria-hidden /> : <Save aria-hidden />} Save
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function FieldError({ id, children }: { id: string; children?: string }) {
  if (!children) return null;
  return <p id={id} className="mt-1 text-xs text-block">{children}</p>;
}

function ChipList({ label, names, onChange, onRemoveLabel }: {
  label: string; names: string[]; onChange: (names: string[]) => void; onRemoveLabel?: () => void;
}) {
  const [value, setValue] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const inputId = `add-${label}`;

  function add() {
    const v = value.trim();
    if (!v) return setErr("Enter a name.");
    if (v.length > MAX_LEN) return setErr(`At most ${MAX_LEN} characters.`);
    if (names.some((n) => n.toLowerCase() === v.toLowerCase())) return setErr(`"${v}" is already in the list.`);
    if (names.length >= MAX_ENTRIES) return setErr(`At most ${MAX_ENTRIES} entries.`);
    onChange([...names, v]);
    setValue("");
    setErr(null);
  }

  return (
    <div className="rounded-lg border bg-muted/30 p-3 sm:p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="font-mono text-sm font-semibold">{label}</span>
          <span className="text-xs tabular-nums text-muted-foreground">{names.length}</span>
        </div>
        {onRemoveLabel && (
          <Button variant="ghost" size="sm" className="h-7 cursor-pointer px-2 text-xs text-muted-foreground hover:text-block" onClick={onRemoveLabel}>
            <X aria-hidden /> Remove label
          </Button>
        )}
      </div>
      <div className="mb-3 flex flex-wrap gap-1.5">
        {names.length === 0 && <span className="text-sm text-muted-foreground">No names yet.</span>}
        {names.map((n) => (
          <span key={n} className="inline-flex max-w-full items-center gap-1 rounded-md border bg-card py-0.5 pl-2 pr-0.5 text-sm">
            <span className="truncate">{n}</span>
            <button
              onClick={() => onChange(names.filter((x) => x !== n))}
              className="grid size-6 shrink-0 cursor-pointer place-items-center rounded text-muted-foreground hover:bg-block/15 hover:text-block focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              aria-label={`Remove ${n} from ${label}`}
            >
              <X className="size-3.5" aria-hidden />
            </button>
          </span>
        ))}
      </div>
      <div className="flex gap-2">
        <label htmlFor={inputId} className="sr-only">Add a name to {label}</label>
        <Input
          id={inputId}
          value={value}
          placeholder={`Add to ${label}…`}
          aria-invalid={!!err}
          aria-describedby={err ? `${inputId}-err` : undefined}
          onChange={(e) => { setValue(e.target.value); setErr(null); }}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }}
        />
        <Button variant="outline" onClick={add} className="shrink-0 cursor-pointer"><Plus aria-hidden /> Add</Button>
      </div>
      <FieldError id={`${inputId}-err`}>{err ?? undefined}</FieldError>
    </div>
  );
}

function NumberField({ id, label, value, onChange, error, step }: {
  id: string; label: string; value: string; onChange: (v: string) => void; error?: string; step?: string;
}) {
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1 block text-xs font-medium text-muted-foreground">{label}</label>
      <Input
        id={id} type="number" inputMode="decimal" step={step ?? "any"} value={value}
        aria-invalid={!!error} aria-describedby={error ? `${id}-err` : undefined}
        className={cn("tabular-nums", error && "border-block/60")}
        onChange={(e) => onChange(e.target.value)}
      />
      <FieldError id={`${id}-err`}>{error}</FieldError>
    </div>
  );
}

// ------------------------------------------------------------------- page
export default function SettingsPage({ protectedHint }: { protectedHint?: boolean }) {
  const [server, setServer] = useState<Settings | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [token, setToken] = useState("");   // kept in memory only
  const [dict, setDict] = useState<DictDraft>({});
  const [classes, setClasses] = useState<ClassesDraft>({ label_classes: {}, generalize_text: {} });
  const [ledger, setLedger] = useState<LedgerDraft>({ population_N: "", k_warn: "", k_block: "" });
  const [qi, setQi] = useState<QIDraft>({});
  const [errors, setErrors] = useState<Record<Section, string | null>>({ dictionary: null, classes: null, ledger: null, qi: null });
  const [saving, setSaving] = useState<Section | "reset" | null>(null);
  const [newLabel, setNewLabel] = useState("");
  const [newLabelErr, setNewLabelErr] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetErr, setResetErr] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  function load() {
    setLoadErr(null);
    api.settings().then((s) => {
      setServer(s); setDict(dictDraft(s)); setClasses(classesDraft(s)); setLedger(ledgerDraft(s)); setQi(qiDraft(s));
    }).catch((e) => setLoadErr(String(e.message || e)));
  }
  useEffect(load, []);

  if (loadErr) {
    return (
      <div className="mx-auto w-full max-w-5xl px-4 py-8 md:px-6">
        <div role="alert" className="rounded-md border border-block/40 bg-block/10 px-4 py-3 text-sm text-block">
          Could not load the settings: {loadErr}
          <Button variant="link" size="sm" className="h-auto cursor-pointer p-0 pl-2 text-block" onClick={load}>Try again</Button>
        </div>
      </div>
    );
  }
  if (!server) {
    return <div className="flex items-center gap-2 px-6 py-10 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" aria-hidden /> Loading settings…</div>;
  }

  const dirty: Record<Section, boolean> = {
    dictionary: !same(dict, dictDraft(server)),
    classes: !same(classes, classesDraft(server)),
    ledger: !same(ledger, ledgerDraft(server)),
    qi: !same(qi, qiDraft(server)),
  };
  const lErr = ledgerErrors(ledger);
  const qErr = Object.fromEntries(Object.entries(qi).map(([k, c]) => [k, catErrors(c)]));
  const protectedMode = server.protected || protectedHint;

  /** After a save, take the server's new state. Other sections keep their unsaved edits. */
  function applyServer(s: Settings, saved: Section | "reset") {
    const keep = (sec: Section) => saved !== "reset" && saved !== sec && dirty[sec];
    setServer(s);
    if (!keep("dictionary")) setDict(dictDraft(s));
    if (!keep("classes")) setClasses(classesDraft(s));
    else setClasses((c) => ({ ...c, label_classes: { ...classesDraft(s).label_classes, ...pick(c.label_classes, s.labels) } }));
    if (!keep("ledger")) setLedger(ledgerDraft(s));
    if (!keep("qi")) setQi(qiDraft(s));
  }

  async function save(sec: Section, run: () => Promise<Settings>, msg: string) {
    setSaving(sec);
    setErrors((e) => ({ ...e, [sec]: null }));
    try {
      applyServer(await run(), sec);
      setNotice(msg);
    } catch (e: any) {
      setErrors((x) => ({ ...x, [sec]: String(e.message || e) }));
    } finally {
      setSaving(null);
    }
  }

  const policyBody = (c: ClassesDraft, l: LedgerDraft) => ({
    class_actions: server.class_actions,
    label_classes: c.label_classes,
    generalize_text: Object.fromEntries(
      Object.entries(c.generalize_text).filter(([, t]) => t.trim()).map(([k, t]) => [k, t.trim()])
    ),
    ledger: { population_N: Number(l.population_N), k_warn: Number(l.k_warn), k_block: Number(l.k_block) },
  });

  const saveDictionary = () => save("dictionary", () => api.saveDictionary(dict, token), "Dictionary saved. It applies to the next message.");
  const saveClasses = () => save("classes", () => api.savePolicy(policyBody(classes, ledgerDraft(server)), token), "Data classes saved. They apply to the next message.");
  const saveLedger = () => save("ledger", () => api.savePolicy(policyBody(classesDraft(server), ledger), token), "Ledger saved. It applies to new sessions.");
  const saveQi = () => save("qi", () => api.saveQuasiIdentifiers({
    categories: Object.fromEntries(Object.entries(qi).map(([name, c]) => [name, {
      weight_bits: Number(c.weight_bits), general_weight_bits: Number(c.general_weight_bits), default_general: c.default_general.trim(),
      ...(c.values ? { values: Object.fromEntries(c.values.map(([k, v]) => [k.trim(), v.trim()])) } : {}),
    }])),
  }, token), "Quasi-identifiers saved. They apply to the next message.");

  async function doReset() {
    setSaving("reset");
    setResetErr(null);
    try {
      applyServer(await api.resetSettings(token), "reset");
      setErrors({ dictionary: null, classes: null, ledger: null, qi: null });
      setConfirmReset(false);
      setNotice("All settings were restored to the original files.");
    } catch (e: any) {
      setResetErr(String(e.message || e));
    } finally {
      setSaving(null);
    }
  }

  function addLabel() {
    const l = newLabel.trim().toUpperCase();
    if (!LABEL_RE.test(l)) return setNewLabelErr("Use uppercase letters and underscore only, e.g. SUPPLIER.");
    if (server!.builtin_labels.includes(l)) return setNewLabelErr(`${l} is already detected by the regex/NER layer.`);
    if (l in dict) return setNewLabelErr(`${l} already exists.`);
    setDict({ ...dict, [l]: [] });
    setNewLabel("");
    setNewLabelErr(null);
  }

  const setCat = (name: string, patch: Partial<CatDraft>) => setQi({ ...qi, [name]: { ...qi[name], ...patch } });

  return (
    <div className="mx-auto w-full max-w-5xl space-y-5 px-4 pb-12 pt-8 md:px-6">
      <div>
        <h2 className="mb-1 text-2xl font-semibold">Settings</h2>
        <p className="max-w-2xl text-sm text-muted-foreground">
          The organization policy of the gateway. Changes are written to <span className="font-mono text-xs">backend/config/*.json</span> and
          used without a restart: dictionary, data classes and quasi-identifiers from the next message, ledger thresholds from new sessions.
        </p>
      </div>

      {notice && (
        <div role="status" className="flex items-start justify-between gap-3 rounded-md border border-ok/40 bg-ok/10 px-3 py-2 text-sm text-ok">
          <span>{notice}</span>
          <button onClick={() => setNotice(null)} aria-label="Dismiss" className="cursor-pointer rounded p-0.5 hover:bg-ok/15"><X className="size-4" aria-hidden /></button>
        </div>
      )}

      {protectedMode && (
        <Card className="border-qi/40">
          <CardContent className="flex flex-col gap-3 pt-6 sm:flex-row sm:items-end">
            <div className="min-w-0 flex-1">
              <label htmlFor="admin-token" className="mb-1 flex items-center gap-1.5 text-sm font-medium">
                <KeyRound className="size-4 text-qi" aria-hidden /> Admin token
              </label>
              <Input id="admin-token" type="password" autoComplete="current-password" value={token} onChange={(e) => setToken(e.target.value)}
                placeholder="Required to save changes" />
            </div>
            <p className="text-xs text-muted-foreground sm:max-w-xs">Settings are protected on this server. The token is kept only in this tab and sent as X-Admin-Token.</p>
          </CardContent>
        </Card>
      )}

      {/* 1. Dictionary */}
      <SectionCard
        title="Organization dictionary"
        description="Names a general NER model can not know. Matching is case-insensitive and on word boundaries."
        dirty={dirty.dictionary} error={errors.dictionary} saving={saving === "dictionary"} canSave
        onSave={saveDictionary} onDiscard={() => setDict(dictDraft(server))}
      >
        <div className="grid gap-3 md:grid-cols-2">
          {Object.entries(dict).map(([label, names]) => (
            <ChipList
              key={label} label={label} names={names}
              onChange={(n) => setDict({ ...dict, [label]: n })}
              onRemoveLabel={label === "CLIENT" || label === "PROJECT" ? undefined : () => {
                const next = { ...dict }; delete next[label]; setDict(next);
              }}
            />
          ))}
        </div>
        <div className="mt-4">
          <label htmlFor="new-label" className="mb-1 block text-xs font-medium text-muted-foreground">Add label</label>
          <div className="flex max-w-md gap-2">
            <Input
              id="new-label" value={newLabel} placeholder="e.g. SUPPLIER" className="font-mono uppercase"
              aria-invalid={!!newLabelErr} aria-describedby={newLabelErr ? "new-label-err" : undefined}
              onChange={(e) => { setNewLabel(e.target.value); setNewLabelErr(null); }}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addLabel(); } }}
            />
            <Button variant="outline" onClick={addLabel} className="shrink-0 cursor-pointer"><Plus aria-hidden /> Add label</Button>
          </div>
          <FieldError id="new-label-err">{newLabelErr ?? undefined}</FieldError>
          <p className="mt-1.5 text-xs text-muted-foreground">A new label starts as Confidential (pseudonymized) in the data classes below.</p>
        </div>
      </SectionCard>

      {/* 2. Data classes */}
      <SectionCard
        title="Data classes"
        description="Each label belongs to a data class, and each class has a fixed action."
        dirty={dirty.classes} error={errors.classes} saving={saving === "classes"} canSave
        onSave={saveClasses} onDiscard={() => setClasses(classesDraft(server))}
      >
        <div className="mb-4 flex flex-wrap gap-2 text-xs">
          {server.classes.map((c) => (
            <span key={c} className="inline-flex items-center gap-1.5 rounded-md border bg-muted/40 px-2 py-1">
              <span className="font-medium">{c}</span><ArrowRight className="size-3 text-muted-foreground" aria-hidden />
              <Badge variant={ACTION_VARIANT[server.class_actions[c]]}>{server.class_actions[c]}</Badge>
            </span>
          ))}
          <span className="self-center text-muted-foreground">(fixed, read-only)</span>
        </div>
        <div className="overflow-hidden rounded-md border">
          <div className="hidden grid-cols-[150px_minmax(0,1fr)_170px_130px] gap-3 border-b bg-muted/40 px-3 py-2 text-[11px] font-medium uppercase tracking-wider text-muted-foreground md:grid">
            <span>Label</span><span>Example</span><span>Data class</span><span>Resulting action</span>
          </div>
          {server.labels.map((label) => {
            const cls = classes.label_classes[label] || "Confidential";
            const action = server.class_actions[cls];
            const example = EXAMPLES[label] ?? (Array.isArray(server.dictionary[label]) ? (server.dictionary[label] as string[])[0] : undefined) ?? "—";
            return (
              <div key={label} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 border-b px-3 py-3 last:border-b-0 md:grid-cols-[150px_minmax(0,1fr)_170px_130px]">
                <div className="min-w-0">
                  <div className="font-mono text-sm font-semibold">{label}</div>
                  <div className="truncate text-xs text-muted-foreground md:hidden">{example}</div>
                </div>
                <span className="hidden min-w-0 truncate text-sm text-muted-foreground md:block">{example}</span>
                <div className="order-3 col-span-2 md:order-none md:col-span-1">
                  <label htmlFor={`cls-${label}`} className="sr-only">Data class of {label}</label>
                  <select
                    id={`cls-${label}`} className={SELECT_CLS} value={cls}
                    onChange={(e) => setClasses({ ...classes, label_classes: { ...classes.label_classes, [label]: e.target.value as DataClass } })}
                  >
                    {server.classes.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
                <div className="order-2 justify-self-end md:order-none md:justify-self-auto"><Badge variant={ACTION_VARIANT[action]}>{action}</Badge></div>
                {cls === "Internal" && (
                  <div className="order-4 col-span-2 md:order-none md:col-span-4">
                    <label htmlFor={`gen-${label}`} className="mb-1 block text-xs text-muted-foreground">Sent instead of the value</label>
                    <Input
                      id={`gen-${label}`} maxLength={MAX_LEN} className="max-w-md"
                      value={classes.generalize_text[label] ?? ""}
                      placeholder={DEFAULT_GENERAL[label] ?? "[generalized]"}
                      onChange={(e) => setClasses({ ...classes, generalize_text: { ...classes.generalize_text, [label]: e.target.value } })}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
        {dirty.dictionary && <p className="mt-2 text-xs text-muted-foreground">Save the dictionary first to see new labels here.</p>}
      </SectionCard>

      {/* 3. Ledger */}
      <SectionCard
        title="Session ledger"
        description={<>k = N / 2<sup>S</sup>. Generalize below k_warn, block below k_block. <span className="text-qi">Applies to new sessions.</span></>}
        dirty={dirty.ledger} error={errors.ledger} saving={saving === "ledger"} canSave={Object.keys(lErr).length === 0}
        onSave={saveLedger} onDiscard={() => setLedger(ledgerDraft(server))}
      >
        <div className="grid gap-4 sm:grid-cols-3">
          <NumberField id="led-N" label="Population N" step="1" value={ledger.population_N} error={lErr.population_N}
            onChange={(v) => setLedger({ ...ledger, population_N: v })} />
          <NumberField id="led-warn" label="k_warn (generalize below)" value={ledger.k_warn} error={lErr.k_warn}
            onChange={(v) => setLedger({ ...ledger, k_warn: v })} />
          <NumberField id="led-block" label="k_block (block below)" value={ledger.k_block} error={lErr.k_block}
            onChange={(v) => setLedger({ ...ledger, k_block: v })} />
        </div>
        <p className="mt-3 font-mono text-xs text-muted-foreground">rule: 1 ≤ k_block &lt; k_warn &lt; N</p>
      </SectionCard>

      {/* 4. Quasi-identifiers */}
      <SectionCard
        title="Quasi-identifiers"
        description="How much one value of each category narrows the set of matching entities (bits), and what is sent when the ledger generalizes."
        dirty={dirty.qi} error={errors.qi} saving={saving === "qi"} canSave={Object.values(qErr).every((e) => e.length === 0)}
        onSave={saveQi} onDiscard={() => setQi(qiDraft(server))}
      >
        <div className="space-y-4">
          {Object.entries(qi).map(([name, c]) => (
            <div key={name} className="rounded-lg border bg-muted/30 p-3 sm:p-4">
              <div className="mb-3 font-mono text-sm font-semibold">{name}</div>
              <div className="grid gap-3 sm:grid-cols-[repeat(2,minmax(0,140px))_minmax(0,1fr)]">
                <NumberField id={`${name}-w`} label="Weight (bits)" value={c.weight_bits} onChange={(v) => setCat(name, { weight_bits: v })} />
                <NumberField id={`${name}-g`} label="Generalized weight" value={c.general_weight_bits} onChange={(v) => setCat(name, { general_weight_bits: v })} />
                <div className="min-w-0">
                  <label htmlFor={`${name}-d`} className="mb-1 block text-xs font-medium text-muted-foreground">Default generalized text</label>
                  <Input id={`${name}-d`} maxLength={MAX_LEN} value={c.default_general} onChange={(e) => setCat(name, { default_general: e.target.value })} />
                </div>
              </div>

              {c.pattern !== undefined && (
                <div className="mt-3">
                  <div className="mb-1 text-xs font-medium text-muted-foreground">Pattern (read-only)</div>
                  <code className="block overflow-x-auto whitespace-pre rounded-md border bg-background px-3 py-2 font-mono text-xs text-muted-foreground">{c.pattern}</code>
                </div>
              )}

              {c.values && (
                <div className="mt-3">
                  <div className="mb-1.5 hidden grid-cols-[minmax(0,1fr)_16px_minmax(0,1fr)_36px] gap-2 text-xs font-medium text-muted-foreground sm:grid">
                    <span>Value</span><span /><span>Generalized value</span><span />
                  </div>
                  <div className="space-y-1.5">
                    {c.values.map(([k, v], i) => (
                      <div key={i} className="grid grid-cols-[minmax(0,1fr)_36px] items-center gap-2 rounded-md border bg-background/40 p-2 sm:grid-cols-[minmax(0,1fr)_16px_minmax(0,1fr)_36px] sm:border-0 sm:bg-transparent sm:p-0">
                        <Input aria-label={`${name} value ${i + 1}`} value={k} maxLength={MAX_LEN} placeholder="Value" className="sm:order-1"
                          onChange={(e) => setCat(name, { values: c.values!.map((row, j) => (j === i ? [e.target.value, row[1]] : row)) })} />
                        <ArrowRight className="hidden size-4 text-muted-foreground sm:order-2 sm:block" aria-hidden />
                        <Input aria-label={`Generalized value of ${k || `row ${i + 1}`}`} value={v} maxLength={MAX_LEN} placeholder="Generalized value" className="order-3"
                          onChange={(e) => setCat(name, { values: c.values!.map((row, j) => (j === i ? [row[0], e.target.value] : row)) })} />
                        <Button variant="ghost" size="icon" className="order-2 cursor-pointer text-muted-foreground hover:text-block sm:order-4"
                          aria-label={`Remove ${k || `row ${i + 1}`}`}
                          onClick={() => setCat(name, { values: c.values!.filter((_, j) => j !== i) })}>
                          <X aria-hidden />
                        </Button>
                      </div>
                    ))}
                  </div>
                  <Button variant="outline" size="sm" className="mt-2 cursor-pointer" disabled={c.values.length >= MAX_ENTRIES}
                    onClick={() => setCat(name, { values: [...c.values!, ["", c.default_general]] })}>
                    <Plus aria-hidden /> Add value
                  </Button>
                </div>
              )}

              {qErr[name].length > 0 && (
                <ul className="mt-3 list-disc space-y-0.5 pl-5 text-xs text-block">{qErr[name].map((e) => <li key={e}>{e}</li>)}</ul>
              )}
            </div>
          ))}
        </div>
      </SectionCard>

      {/* Reset */}
      <Card className="border-block/30">
        <CardContent className="flex flex-col gap-3 pt-6 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="text-sm font-semibold">Reset to defaults</div>
            <p className="text-sm text-muted-foreground">Restores the original policy files saved before the first change.</p>
          </div>
          {!confirmReset ? (
            <Button variant="outline" className="cursor-pointer border-block/40 text-block hover:bg-block/10 hover:text-block" onClick={() => setConfirmReset(true)}>
              <RotateCcw aria-hidden /> Reset to defaults
            </Button>
          ) : (
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Confirm reset">
              <span className="text-sm">All changes will be lost. Continue?</span>
              <Button variant="ghost" size="sm" className="cursor-pointer" onClick={() => setConfirmReset(false)} disabled={saving === "reset"}>Cancel</Button>
              <Button variant="destructive" size="sm" className="cursor-pointer" onClick={doReset} disabled={saving === "reset"}>
                {saving === "reset" ? <Loader2 className="animate-spin" aria-hidden /> : <RotateCcw aria-hidden />} Yes, reset
              </Button>
            </div>
          )}
        </CardContent>
        {resetErr && <div role="alert" className="mx-6 mb-6 rounded-md border border-block/40 bg-block/10 px-3 py-2 text-sm text-block">{resetErr}</div>}
      </Card>
    </div>
  );
}

function pick<T>(obj: Record<string, T>, keys: string[]): Record<string, T> {
  return Object.fromEntries(Object.entries(obj).filter(([k]) => keys.includes(k)));
}
