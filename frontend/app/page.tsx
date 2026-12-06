"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity, ArrowUp, ArrowUpRight, Bot, Eye, EyeOff, FileText, KeyRound, ListTree,
  Loader2, Mail, RotateCcw, Settings2, ShieldAlert, ShieldCheck, TriangleAlert, X,
} from "lucide-react";
import { api, API_URL, ChatResult, Finding, Health, LedgerState } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import PipelineLog from "./PipelineLog";
import SettingsPage from "./SettingsPage";

type Turn = { id: number; message: string; result?: ChatResult; error?: string; pending: boolean; at?: string };
type Action = Finding["action"];
type View = "chat" | "log" | "settings";

const SAMPLES = [
  { tag: "Email", icon: Mail, text: "Draft an email to John Doe at Acme about the Falcon budget of 2M USD." },
  { tag: "Summary", icon: FileText, text: "Summarize the meeting: Ahmet Öztürk presented the Bluebird roadmap and Initech wants a pilot." },
  { tag: "Restricted data", icon: KeyRound, text: "Our config has api_key = sk-test-4f9a8b7c6d5e4f3a2b1c, why is the request rejected?" },
];

const LEDGER_DEMO = [
  "Our team works in Istanbul. Can you suggest a name for our team channel?",
  "We build a fintech product. What features do users expect?",
  "The team has six members. How should we organize sprints?",
  "I am the backend lead, how do I review pull requests faster?",
  "We were founded in 2019. Can you write a short about page for us?",
];

const ACTION_TEXT: Record<Action, string> = {
  pseudonymize: "pseudonymized",
  generalize: "generalized",
  block: "blocked",
  ledger: "tracked",
  allow: "allowed",
};

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function Highlighted({ text, findings }: { text: string; findings: Finding[] }) {
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  [...findings].sort((a, b) => a.start - b.start).forEach((f, i) => {
    if (f.start < cursor) return;
    parts.push(text.slice(cursor, f.start));
    parts.push(
      <span key={i} className={`hl hl-${f.action}`} title={`${f.label} · ${f.data_class} · ${ACTION_TEXT[f.action]}`}>
        {text.slice(f.start, f.end)}
      </span>
    );
    cursor = f.end;
  });
  parts.push(text.slice(cursor));
  return <>{parts}</>;
}

function SentText({ text, findings }: { text: string; findings: Finding[] }) {
  const markers = useMemo(() => {
    const m = new Map<string, string>();
    findings.forEach((f) => {
      if (!f.sent_as) return;
      if (f.action === "pseudonymize") m.set(f.sent_as, "ph");
      else if (f.action === "generalize" || (f.action === "ledger" && f.sent_as !== f.text)) m.set(f.sent_as, "ph-gen");
    });
    return m;
  }, [findings]);
  if (markers.size === 0) return <>{text}</>;
  const re = new RegExp(`(${[...markers.keys()].sort((a, b) => b.length - a.length).map(escapeRe).join("|")})`, "g");
  return (
    <>
      {text.split(re).map((part, i) =>
        markers.has(part) ? <span key={i} className={markers.get(part)}>{part}</span> : part
      )}
    </>
  );
}

function Answer({ text }: { text: string }) {
  // Light formatting for **bold**; everything else stays as plain text.
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return (
    <>
      {parts.map((p, i) => (p.startsWith("**") && p.endsWith("**") ? <strong key={i} className="font-semibold">{p.slice(2, -2)}</strong> : p))}
    </>
  );
}

function fmtK(k: number) {
  return k >= 1000 ? Math.round(k).toLocaleString() : k.toFixed(1);
}

function StatusDot({ on }: { on: boolean }) {
  return <span className={cn("size-1.5 rounded-full", on ? "bg-ok shadow-[0_0_6px_hsl(var(--ok))]" : "bg-block")} aria-hidden />;
}

function Meter({ ledger }: { ledger: LedgerState | null }) {
  if (!ledger) return <p className="text-sm text-muted-foreground">Start a session to see the disclosure score.</p>;
  const logN = Math.log10(ledger.N);
  const pos = (k: number) => `${Math.min(100, Math.max(0, (Math.log10(Math.max(k, 1)) / logN) * 100))}%`;
  const label = { ok: "Safe", warn: "Generalizing", block: "Blocking" }[ledger.status];
  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="min-w-0">
          <div className="font-heading text-3xl font-semibold tabular-nums tracking-tight">{fmtK(ledger.k)}</div>
          <div className="whitespace-nowrap text-xs text-muted-foreground">matching entities (k)</div>
        </div>
        <Badge variant={ledger.status} className="mt-1.5 shrink-0">{label}</Badge>
      </div>
      <div className="relative mb-1.5 mt-4 h-2 rounded-full bg-gradient-to-r from-block/50 via-qi/40 to-ok/50">
        <span className="absolute -top-1 h-4 w-px bg-muted-foreground/70" style={{ left: pos(ledger.k_block) }} />
        <span className="absolute -top-1 h-4 w-px bg-muted-foreground/70" style={{ left: pos(ledger.k_warn) }} />
        <span
          className="absolute -top-1 size-4 -translate-x-1/2 rounded-full border-2 border-background bg-foreground shadow transition-[left] duration-500"
          style={{ left: pos(ledger.k) }}
        />
      </div>
      <div className="flex justify-between gap-2 text-[11px] text-muted-foreground tabular-nums">
        <span>1</span>
        <span className="text-center">block &lt; {ledger.k_block} · warn &lt; {ledger.k_warn}</span>
        <span>{ledger.N.toLocaleString()}</span>
      </div>
      <div className="mt-3 rounded-md border bg-muted/50 px-2.5 py-1.5 font-mono text-[11.5px] text-muted-foreground">
        S = {ledger.score_bits} bits · k = N / 2^S
      </div>
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="text-sm text-muted-foreground">{children}</p>;
}

function Row({ children }: { children: React.ReactNode }) {
  return <div className="flex items-center justify-between gap-3 rounded-md border bg-muted/40 px-3 py-2 text-sm">{children}</div>;
}

export default function Home() {
  const [health, setHealth] = useState<Health | null>(null);
  const [healthErr, setHealthErr] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [ledger, setLedger] = useState<LedgerState | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [showRaw, setShowRaw] = useState<Record<number, boolean>>({});
  const [view, setView] = useState<View>("chat");
  const [panelOpen, setPanelOpen] = useState(false); // session panel as a drawer below the lg breakpoint
  const endRef = useRef<HTMLDivElement>(null);
  const nextId = useRef(1);

  useEffect(() => {
    api.health().then(setHealth).catch((e) => setHealthErr(String(e.message || e)));
    api.newSession().then((s) => { setSessionId(s.session_id); setLedger(s.ledger); }).catch(() => {});
  }, []);

  // Follow new messages, but do not jump to the bottom when the chat is empty.
  useEffect(() => { if (turns.length) endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [turns]);

  // Drawer: close with Escape, and do not scroll the page behind it.
  useEffect(() => {
    if (!panelOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setPanelOpen(false); };
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = ""; };
  }, [panelOpen]);

  const last = [...turns].reverse().find((t) => t.result)?.result;
  const vault = [...turns].reverse().find((t) => t.result?.vault)?.result?.vault;
  const logCount = turns.filter((t) => t.result || t.error).length;

  async function send(message: string, sid: string | null = sessionId): Promise<string | null> {
    const id = nextId.current++;
    setTurns((t) => [...t, { id, message, pending: true }]);
    try {
      const r = await api.chat(sid, message);
      setSessionId(r.session_id);
      setLedger(r.ledger);
      const at = new Date().toLocaleTimeString();
      setTurns((t) => t.map((x) => (x.id === id ? { ...x, result: r, pending: false, at } : x)));
      return r.session_id;
    } catch (e: any) {
      const at = new Date().toLocaleTimeString();
      setTurns((t) => t.map((x) => (x.id === id ? { ...x, error: String(e.message || e), pending: false, at } : x)));
      return sid;
    }
  }

  async function submit(text?: string) {
    const message = (text ?? input).trim();
    if (!message || busy) return;
    setInput("");
    setBusy(true);
    await send(message);
    setBusy(false);
  }

  async function runLedgerDemo() {
    if (busy) return;
    setBusy(true);
    let sid = sessionId;
    if (turns.length) {
      const s = await api.reset(sessionId || "none");
      sid = s.session_id;
      setSessionId(sid);
      setLedger(s.ledger);
      setTurns([]);
    }
    for (const m of LEDGER_DEMO) sid = await send(m, sid);
    setBusy(false);
  }

  function inspect(id: number) {
    setView("log");
    setTimeout(() => document.getElementById(`log-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  }

  async function reset() {
    if (busy) return;
    const s = await api.reset(sessionId || "none");
    setSessionId(s.session_id);
    setLedger(s.ledger);
    setTurns([]);
    setShowRaw({});
  }

  return (
    <div className="flex min-h-dvh flex-col">
      {/* Header */}
      <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-x-2 gap-y-2 border-b sm:gap-x-4 bg-background/80 px-4 py-2 backdrop-blur md:h-14 md:flex-nowrap md:py-0 md:px-6">
        <div className="flex min-w-0 items-center gap-2 sm:gap-2.5">
          <div className="grid size-8 place-items-center rounded-md bg-primary/15 text-primary ring-1 ring-primary/30">
            <ShieldCheck className="size-[18px]" aria-hidden />
          </div>
          <div className="leading-tight">
            <div className="font-heading text-[15px] font-semibold">Prompt Gateway</div>
            <div className="font-mono text-[10.5px] uppercase tracking-widest text-muted-foreground">SAPG</div>
          </div>
        </div>

        <Tabs
          className="order-last w-full md:order-none md:w-auto"
          value={view}
          onValueChange={(v) => { setView(v as View); setPanelOpen(false); if (v !== "chat") window.scrollTo({ top: 0 }); }}
        >
          <TabsList className="grid w-full grid-cols-3 md:inline-flex md:w-auto">
            <TabsTrigger value="chat" className="cursor-pointer px-2 sm:px-3">Chat</TabsTrigger>
            <TabsTrigger value="log" className="cursor-pointer gap-1.5 px-2 sm:px-3">
              <span className="sm:hidden">Log</span><span className="hidden sm:inline">Pipeline log</span>
              <span className="rounded bg-muted px-1.5 text-[11px] tabular-nums text-muted-foreground">{logCount}</span>
            </TabsTrigger>
            <TabsTrigger value="settings" className="cursor-pointer gap-1.5 px-2 sm:px-3">
              <Settings2 className="hidden size-3.5 sm:block" aria-hidden /> Settings
            </TabsTrigger>
          </TabsList>
        </Tabs>

        <div className="flex min-w-0 items-center justify-end gap-1.5 sm:gap-2">
          {health ? (
            <>
              <Badge variant="outline" className="hidden gap-1.5 font-mono font-normal text-muted-foreground xl:inline-flex">
                <StatusDot on={health.provider === "mock" || health.key_set} />
                {health.provider === "mock" ? "offline mock" : health.model}
              </Badge>
              <Badge variant="outline" className="hidden gap-1.5 font-mono font-normal text-muted-foreground lg:inline-flex">
                <StatusDot on={health.ner.available} />
                NER {health.ner.available ? "on" : "off"}
              </Badge>
            </>
          ) : (
            <Badge variant="outline" className="min-w-0 gap-1.5 font-normal text-muted-foreground" title={healthErr ? `Backend not reachable (${API_URL})` : undefined}>
              <StatusDot on={false} />
              <span className="truncate">{healthErr ? <>Backend not reachable<span className="hidden sm:inline"> ({API_URL})</span></> : "Connecting…"}</span>
            </Badge>
          )}
          {view !== "settings" && ledger && (
            <Button
              variant="outline" size="sm" className="shrink-0 cursor-pointer gap-1.5 lg:hidden"
              onClick={() => setPanelOpen(true)} aria-expanded={panelOpen} aria-controls="session-panel"
              aria-label={`Session details, k = ${fmtK(ledger.k)}`}
            >
              <span className={cn("size-2 rounded-full", { ok: "bg-ok", warn: "bg-qi", block: "bg-block" }[ledger.status])} aria-hidden />
              <span className="font-mono text-xs tabular-nums">k {Intl.NumberFormat("en", { notation: "compact" }).format(ledger.k)}</span>
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={reset} disabled={busy} className="shrink-0 cursor-pointer" aria-label="New session">
            <RotateCcw aria-hidden /> <span className="hidden sm:inline">New session</span>
          </Button>
        </div>
      </header>

      <div className={cn("grid flex-1 grid-cols-1", view !== "settings" && "lg:grid-cols-[minmax(0,1fr)_340px] xl:grid-cols-[minmax(0,1fr)_380px]")}>
        <main className="flex min-w-0 flex-col">
          {view === "settings" ? (
            <SettingsPage protectedHint={health?.settings_protected} />
          ) : view === "log" ? (
            <PipelineLog turns={turns} onBack={() => setView("chat")} />
          ) : (
            <>
              <div className="mx-auto w-full max-w-3xl flex-1 px-4 pb-6 pt-6 sm:pt-8 md:px-6">
                {turns.length === 0 && (
                  <div className="relative pt-4 sm:pt-[8vh]">
                    <div className="grid-bg pointer-events-none absolute inset-0 -z-10" aria-hidden />
                    <div className="mb-8 text-center">
                      <Badge variant="ok" className="mb-4 gap-1.5 text-center">
                        <ShieldCheck className="size-3.5" aria-hidden /> Every prompt is checked before it leaves
                      </Badge>
                      <h1 className="mb-3 text-2xl font-semibold sm:text-3xl md:text-4xl">What do you want to ask?</h1>
                      <p className="mx-auto max-w-xl text-sm text-muted-foreground sm:text-base">
                        Your message goes through the gateway first. Sensitive items are replaced or blocked before anything
                        reaches the chatbot, and real names are put back in the answer.
                      </p>
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {SAMPLES.map(({ tag, icon: Icon, text }) => (
                        <button
                          key={text}
                          onClick={() => submit(text)}
                          disabled={busy}
                          className="group min-w-0 cursor-pointer rounded-lg border bg-card p-4 text-left text-sm transition-colors hover:border-primary/40 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <div className="mb-2 flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
                            <Icon className="size-3.5 text-primary" aria-hidden /> {tag}
                          </div>
                          <span className="leading-relaxed [overflow-wrap:anywhere]">{text}</span>
                        </button>
                      ))}
                      <button
                        onClick={runLedgerDemo}
                        disabled={busy}
                        className="min-w-0 cursor-pointer rounded-lg border border-qi/30 bg-qi/5 p-4 text-left text-sm transition-colors hover:border-qi/60 hover:bg-qi/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <div className="mb-2 flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-qi">
                          <Activity className="size-3.5" aria-hidden /> Session ledger demo
                        </div>
                        <span className="leading-relaxed">Five harmless messages that together describe one company. Watch k fall.</span>
                      </button>
                    </div>
                  </div>
                )}

                {turns.map((t) => {
                  const r = t.result;
                  return (
                    <div className="mb-8" key={t.id}>
                      <div className="flex justify-end">
                        <div className="max-w-[92%] whitespace-pre-wrap rounded-2xl [overflow-wrap:anywhere] sm:max-w-[85%] rounded-br-sm bg-secondary px-4 py-2.5">
                          {r ? <Highlighted text={t.message} findings={r.findings} /> : t.message}
                        </div>
                      </div>

                      {r && r.status === "sent" && r.sanitized !== null && (
                        <div className="ml-auto mt-2 max-w-full rounded-lg border border-dashed sm:max-w-[85%] border-primary/30 bg-primary/5 px-4 py-3 text-sm">
                          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                            <span className="flex items-center gap-1.5 text-primary"><ArrowUpRight className="size-3.5" aria-hidden /> Sent to the chatbot</span>
                            <span className="font-mono normal-case tracking-normal tabular-nums">{r.gateway_ms} ms in gateway</span>
                          </div>
                          <div className="whitespace-pre-wrap [overflow-wrap:anywhere]"><SentText text={r.sanitized} findings={r.findings} /></div>
                        </div>
                      )}
                      {r && r.status === "blocked" && (
                        <div role="alert" className="ml-auto mt-2 max-w-full rounded-lg sm:max-w-[85%] border border-block/40 bg-block/10 px-4 py-3 text-sm">
                          <div className="mb-1 flex items-center gap-1.5 font-semibold text-block">
                            <ShieldAlert className="size-4" aria-hidden /> Not sent
                          </div>
                          <p className="text-foreground/90">{r.block_reason}</p>
                          <Button variant="link" size="sm" className="mt-1 h-auto cursor-pointer p-0 text-block" onClick={() => inspect(t.id)}>
                            Inspect pipeline
                          </Button>
                        </div>
                      )}

                      {t.pending && (
                        <div className="mt-5 flex items-center gap-3 text-sm text-muted-foreground">
                          <div className="grid size-8 place-items-center rounded-md bg-primary/10 text-primary"><Bot className="size-4" aria-hidden /></div>
                          <Loader2 className="size-4 animate-spin" aria-hidden /> Checking and sending…
                        </div>
                      )}
                      {r && r.answer !== null && (
                        <div className="mt-5 flex gap-3">
                          <div className="grid size-8 shrink-0 place-items-center rounded-md bg-primary/10 text-primary ring-1 ring-primary/20">
                            <Bot className="size-4" aria-hidden />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="whitespace-pre-wrap [overflow-wrap:anywhere]"><Answer text={r.answer} /></div>
                            <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                              {r.restore && r.restore.restored_placeholders.length > 0 && (
                                <span>Restored <span className="font-mono">{r.restore.restored_placeholders.join(", ")}</span></span>
                              )}
                              {r.restore && !r.restore.ok && (
                                <span className="flex items-center gap-1 text-block"><TriangleAlert className="size-3.5" aria-hidden />{r.restore.warnings.join(" ")}</span>
                              )}
                              {r.llm_ms !== null && <span className="tabular-nums">{(r.llm_ms / 1000).toFixed(1)} s model time</span>}
                              <Button variant="ghost" size="sm" className="h-7 cursor-pointer px-2 text-xs" onClick={() => inspect(t.id)}>
                                <ListTree aria-hidden /> Inspect pipeline
                              </Button>
                              <Button
                                variant="ghost" size="sm" className="h-7 cursor-pointer px-2 text-xs"
                                aria-expanded={!!showRaw[t.id]}
                                onClick={() => setShowRaw((s) => ({ ...s, [t.id]: !s[t.id] }))}
                              >
                                {showRaw[t.id] ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
                                {showRaw[t.id] ? "Hide" : "Show"} what the chatbot returned
                              </Button>
                            </div>
                            {showRaw[t.id] && (
                              <div className="mt-2 whitespace-pre-wrap rounded-md border bg-muted/50 px-3 py-2.5 font-mono text-[13px] text-muted-foreground">{r.answer_raw}</div>
                            )}
                          </div>
                        </div>
                      )}
                      {t.error && (
                        <div role="alert" className="mt-3 flex items-start gap-2 rounded-md border border-block/40 bg-block/10 px-3 py-2 text-sm text-block">
                          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /> <span>Error: {t.error}</span>
                        </div>
                      )}
                    </div>
                  );
                })}
                <div ref={endRef} />
              </div>

              {/* Composer */}
              <div className="sticky bottom-0 bg-gradient-to-t from-background via-background to-transparent px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-6 sm:px-4 sm:pb-5 md:px-6">
                <div className="mx-auto max-w-3xl rounded-xl border bg-card p-2 shadow-lg shadow-black/20 transition-colors focus-within:border-primary/50">
                  <label htmlFor="msg" className="sr-only">Message</label>
                  <Textarea
                    id="msg"
                    value={input}
                    placeholder="Write a message…"
                    className="max-h-56 min-h-[52px] resize-none border-0 bg-transparent shadow-none focus-visible:ring-0"
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(); }
                    }}
                  />
                  <div className="flex items-center justify-between gap-2 px-1 sm:px-2">
                    <span className="hidden text-xs text-muted-foreground sm:inline">
                      <kbd className="rounded border bg-muted px-1 font-mono text-[10.5px]">Enter</kbd> to send ·{" "}
                      <kbd className="rounded border bg-muted px-1 font-mono text-[10.5px]">Shift+Enter</kbd> new line
                    </span>
                    <Button size="icon" onClick={() => submit()} disabled={busy || !input.trim()} aria-label="Send" className="cursor-pointer">
                      {busy ? <Loader2 className="animate-spin" aria-hidden /> : <ArrowUp aria-hidden />}
                    </Button>
                  </div>
                </div>
              </div>
            </>
          )}
        </main>

        {/* Side panel */}
        {panelOpen && <div className="fixed inset-0 z-30 bg-black/60 backdrop-blur-sm lg:hidden" onClick={() => setPanelOpen(false)} aria-hidden />}
        <aside
          id="session-panel"
          aria-label="Session details"
          className={cn(
            "space-y-4 p-4",
            // below lg: a drawer that slides in from the right
            "max-lg:fixed max-lg:inset-y-0 max-lg:right-0 max-lg:z-40 max-lg:w-full max-lg:max-w-sm max-lg:overflow-y-auto max-lg:border-l max-lg:bg-background max-lg:shadow-2xl max-lg:transition-[transform,visibility] max-lg:duration-300",
            !panelOpen && "max-lg:invisible max-lg:translate-x-full",
            // lg and up: a sticky column next to the chat
            "lg:sticky lg:top-14 lg:h-[calc(100dvh-3.5rem)] lg:overflow-y-auto lg:border-l lg:bg-card/30",
            view === "settings" && "lg:hidden"
          )}
        >
          <div className="flex items-center justify-between lg:hidden">
            <h2 className="text-base font-semibold">Session</h2>
            <Button variant="ghost" size="icon" className="cursor-pointer" onClick={() => setPanelOpen(false)} aria-label="Close session details">
              <X aria-hidden />
            </Button>
          </div>
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Session disclosure</CardTitle>
              <CardDescription>How many entities still match what this session revealed.</CardDescription>
            </CardHeader>
            <CardContent><Meter ledger={ledger} /></CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3"><CardTitle className="text-base">Revealed quasi-identifiers</CardTitle></CardHeader>
            <CardContent className="space-y-1.5">
              {ledger && ledger.revealed.length > 0 ? (
                ledger.revealed.map((r, i) => (
                  <Row key={i}>
                    <div className="min-w-0">
                      <div className="truncate">{r.value}</div>
                      <div className="text-xs capitalize text-muted-foreground">{r.category.replace("_", " ")}</div>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      {r.generalized ? <Badge variant="generalize">sent as “{r.sent_as}”</Badge> : <Badge variant="allow">sent</Badge>}
                      <span className="font-mono text-[11px] text-muted-foreground">{r.weight_bits} bits</span>
                    </div>
                  </Row>
                ))
              ) : (
                <Empty>Nothing yet.</Empty>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3"><CardTitle className="text-base">Last message</CardTitle></CardHeader>
            <CardContent className="space-y-1.5">
              {last && last.findings.length > 0 ? (
                last.findings.map((f, i) => (
                  <Row key={i}>
                    <div className="min-w-0">
                      <div className="truncate font-mono text-[13px]">{f.text}</div>
                      <div className="text-xs text-muted-foreground">{f.label === "QI" ? f.category.replace("_", " ") : f.label} · {f.source}</div>
                    </div>
                    <Badge variant={f.action} className="shrink-0">{ACTION_TEXT[f.action]}</Badge>
                  </Row>
                ))
              ) : (
                <Empty>{last ? "No sensitive items found." : "Send a message to see what the gateway found."}</Empty>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Pseudonym vault</CardTitle>
              <CardDescription>Kept inside the organization. The chatbot never sees this table.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-1.5">
              {vault && vault.length > 0 ? (
                vault.map((v) => (
                  <Row key={v.placeholder}>
                    <span className="ph">{v.placeholder}</span>
                    <span className="truncate">{v.value}</span>
                  </Row>
                ))
              ) : (
                <Empty>Empty.</Empty>
              )}
            </CardContent>
          </Card>
        </aside>
      </div>
    </div>
  );
}
