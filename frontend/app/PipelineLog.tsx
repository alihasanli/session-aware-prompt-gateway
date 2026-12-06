"use client";

import { ArrowLeft, Download } from "lucide-react";
import { ChatResult, Finding } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export type LogTurn = { id: number; message: string; result?: ChatResult; error?: string; pending: boolean; at?: string };

type Tone = "ok" | "warn" | "block" | "muted";

const ACTION_LABEL: Record<string, string> = {
  pseudonymize: "Pseudonymized",
  generalize: "Generalized",
  block: "Blocked",
  ledger: "Tracked by ledger",
  allow: "Allowed",
};

const SOURCE_LABEL: Record<string, string> = {
  regex: "Pattern (regex)",
  ner: "NER model",
  dictionary: "Org. dictionary",
  qi: "Quasi-identifier list",
};

function fmtK(k: number) {
  return k >= 1000 ? Math.round(k).toLocaleString() : k.toFixed(1);
}

function Highlight({ text, findings }: { text: string; findings: Finding[] }) {
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  [...findings].sort((a, b) => a.start - b.start).forEach((f, i) => {
    if (f.start < cursor) return;
    parts.push(text.slice(cursor, f.start));
    parts.push(<span key={i} className={`hl hl-${f.action}`}>{text.slice(f.start, f.end)}</span>);
    cursor = f.end;
  });
  parts.push(text.slice(cursor));
  return <>{parts}</>;
}

function Placeholders({ text }: { text: string }) {
  return (
    <>
      {text.split(/(\b[A-Z]+_\d+\b)/g).map((p, i) =>
        /^[A-Z]+_\d+$/.test(p) ? <span key={i} className="ph">{p}</span> : p
      )}
    </>
  );
}

const DOT_TONE: Record<Tone, string> = {
  ok: "bg-ok/15 text-ok ring-ok/40",
  warn: "bg-qi/15 text-qi ring-qi/40",
  block: "bg-block/15 text-block ring-block/40",
  muted: "bg-muted text-muted-foreground ring-border",
};

function Step({ n, title, meta, tone, children }: {
  n: number; title: string; meta?: React.ReactNode; tone?: Tone; children: React.ReactNode;
}) {
  return (
    <div className={cn("group grid grid-cols-[28px_minmax(0,1fr)] gap-2 sm:gap-3", tone === "muted" && "opacity-60")}>
      <div className="relative flex justify-center">
        <span className={cn("relative z-10 grid size-7 place-items-center rounded-full font-mono text-xs font-semibold ring-1",
          tone ? DOT_TONE[tone] : "bg-secondary text-muted-foreground ring-border")}>{n}</span>
        <span className="absolute bottom-0 top-8 w-px bg-border group-last:hidden" aria-hidden />
      </div>
      <div className="min-w-0 pb-5">
        <div className="mb-2 mt-1 flex flex-wrap items-baseline justify-between gap-2">
          <span className="text-sm font-semibold">{title}</span>
          {meta && <span className="text-xs text-muted-foreground">{meta}</span>}
        </div>
        {children}
      </div>
    </div>
  );
}

function TextBox({ className, children }: { className?: string; children: React.ReactNode }) {
  return <div className={cn("whitespace-pre-wrap rounded-md border bg-muted/40 px-3 py-2.5 text-sm [overflow-wrap:anywhere]", className)}>{children}</div>;
}

function Note({ children }: { children: React.ReactNode }) {
  return <p className="text-sm text-muted-foreground">{children}</p>;
}

function Callout({ tone, children }: { tone: "block" | "warn"; children: React.ReactNode }) {
  return (
    <div role="alert" className={cn("mt-2.5 rounded-md border px-3 py-2 text-sm",
      tone === "block" ? "border-block/40 bg-block/10 text-block" : "border-qi/40 bg-qi/10 text-qi")}>
      {children}
    </div>
  );
}

function Stat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-1 rounded-md border bg-muted/40 px-3 py-2">
      <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{label}</span>
      <span className="font-heading text-lg font-semibold tabular-nums">{children}</span>
    </div>
  );
}

function LogCard({ id, title, sub, status, children }: {
  id: number; title: string; sub?: React.ReactNode; status: React.ReactNode; children: React.ReactNode;
}) {
  return (
    <Card id={`log-${id}`} className="mb-4 scroll-mt-20 overflow-hidden">
      <header className="flex items-center justify-between gap-3 border-b bg-muted/30 px-4 py-3.5 sm:px-5">
        <div className="min-w-0">
          <div className="font-heading text-base font-semibold">{title}</div>
          {sub && <div className="mt-0.5 font-mono [overflow-wrap:anywhere] sm:truncate text-[11.5px] text-muted-foreground">{sub}</div>}
        </div>
        {status}
      </header>
      <div className="px-3 pt-5 sm:px-5">{children}</div>
    </Card>
  );
}

function TurnLog({ t, prevRevealed }: { t: LogTurn; prevRevealed: Set<string> }) {
  const r = t.result;
  if (!r) {
    return (
      <LogCard id={t.id} title="Message" status={<Badge variant={t.error ? "block" : "warn"}>{t.error ? "Error" : "Processing"}</Badge>}>
        <Step n={1} title="Employee input"><TextBox>{t.message}</TextBox></Step>
        {t.error && <div className="mb-5 ml-10"><Callout tone="block">{t.error}</Callout></div>}
      </LogCard>
    );
  }

  const sensitive = r.findings.filter((f) => f.label !== "QI");
  const qis = r.findings.filter((f) => f.label === "QI");
  const counts = sensitive.reduce<Record<string, number>>((acc, f) => ({ ...acc, [f.action]: (acc[f.action] || 0) + 1 }), {});
  const d = r.ledger_decision;
  const added = r.ledger.revealed.filter((x) => !prevRevealed.has(`${x.category}|${x.value.toLowerCase()}`));
  const blockedByPolicy = r.status === "blocked" && sensitive.some((f) => f.action === "block");
  const blockedByLedger = r.status === "blocked" && !blockedByPolicy;
  const ledgerTone: "ok" | "warn" | "block" = blockedByLedger ? "block" : d.status === "warn" ? "warn" : "ok";

  return (
    <LogCard
      id={t.id}
      title={`Turn ${r.turn}`}
      sub={<>
        {t.at} · session {r.session_id} · gateway {r.gateway_ms} ms
        {r.llm_ms !== null && ` · model ${(r.llm_ms / 1000).toFixed(1)} s`}
        {r.model && ` · ${r.model}`}
      </>}
      status={<Badge variant={r.status === "sent" ? "ok" : "block"}>{r.status === "sent" ? "Sent" : "Blocked"}</Badge>}
    >
      <Step n={1} title="Employee input" meta={`${r.original.length} characters`}>
        <TextBox><Highlight text={r.original} findings={r.findings} /></TextBox>
      </Step>

      <Step n={2} title="Detection" meta={`${sensitive.length} sensitive item${sensitive.length === 1 ? "" : "s"} · ${qis.length} quasi-identifier${qis.length === 1 ? "" : "s"}`}>
        {r.findings.length === 0 ? (
          <Note>Nothing sensitive was found. The prompt can go out unchanged.</Note>
        ) : (
          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  {["Found text", "Type", "Found by", "Data class", "Action", "Sent as"].map((h) => (
                    <TableHead key={h} className="h-9 whitespace-nowrap text-[11px] uppercase tracking-wider">{h}</TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {r.findings.map((f, i) => (
                  <TableRow key={i}>
                    <TableCell className="font-mono text-[12.5px]">{f.text}</TableCell>
                    <TableCell>{f.label === "QI" ? f.category.replace("_", " ") : f.label}</TableCell>
                    <TableCell className="whitespace-nowrap text-muted-foreground">{SOURCE_LABEL[f.source] || f.source}</TableCell>
                    <TableCell>{f.data_class}</TableCell>
                    <TableCell><Badge variant={f.action} className="whitespace-nowrap">{ACTION_LABEL[f.action]}</Badge></TableCell>
                    <TableCell className="font-mono text-[12.5px]">
                      {f.sent_as === null ? <span className="font-sans text-muted-foreground">not sent</span>
                        : f.sent_as === f.text ? <span className="font-sans text-muted-foreground">unchanged</span>
                        : f.sent_as}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </Step>

      <Step n={3} title="Policy decision" tone={blockedByPolicy ? "block" : undefined}
        meta={Object.entries(counts).map(([a, n]) => `${n} ${ACTION_LABEL[a].toLowerCase()}`).join(" · ") || "no action needed"}>
        {blockedByPolicy ? (
          <Callout tone="block">{r.block_reason}</Callout>
        ) : (
          <Note>No restricted data. Confidential items are replaced with placeholders, internal values are generalized.</Note>
        )}
      </Step>

      <Step n={4} title="Session disclosure ledger" tone={ledgerTone}>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label="S before">{d.score_before_bits} bits</Stat>
          <Stat label="k before">{fmtK(d.k_before)}</Stat>
          <div className="flex flex-col items-start gap-1.5 rounded-md border bg-muted/40 px-3 py-2">
            <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Decision</span>
            <Badge variant={ledgerTone}>
              {blockedByLedger ? "Block" : blockedByPolicy ? "Not evaluated" : d.status === "warn" ? "Generalize" : "Send"}
            </Badge>
          </div>
          <Stat label="k after">{fmtK(r.ledger.k)}</Stat>
        </div>
        <div className="mt-2.5 font-mono text-[11.5px] text-muted-foreground">
          k = N / 2^S = {r.ledger.N.toLocaleString()} / 2^{d.score_before_bits} · warn below {r.ledger.k_warn}, block below {r.ledger.k_block}
        </div>
        {added.length > 0 && (
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            Added this turn:
            {added.map((x, i) => (
              <Badge key={i} variant="ledger">
                {x.value}{x.generalized ? ` → “${x.sent_as}”` : ""} · {x.weight_bits} bits
              </Badge>
            ))}
          </div>
        )}
        {blockedByLedger && <Callout tone="block">{r.block_reason}</Callout>}
      </Step>

      <Step n={5} title="Sent to the chatbot" tone={r.status === "sent" ? undefined : "muted"}
        meta={r.status === "sent" ? "this is all the provider sees" : undefined}>
        {r.status === "sent" && r.sanitized !== null ? (
          <TextBox className="border-primary/30 bg-primary/5"><Placeholders text={r.sanitized} /></TextBox>
        ) : (
          <Note>Nothing was sent. The provider received no request for this message.</Note>
        )}
      </Step>

      {r.status === "sent" && (
        <>
          <Step n={6} title="Chatbot response (raw)" meta="as the provider wrote it">
            <TextBox className="max-h-64 overflow-auto font-mono text-[13px] text-muted-foreground"><Placeholders text={r.answer_raw || ""} /></TextBox>
          </Step>
          <Step n={7} title="Restored answer shown to the employee" tone={r.restore && !r.restore.ok ? "warn" : "ok"}
            meta={r.restore?.restored_placeholders.length ? `restored ${r.restore.restored_placeholders.join(", ")}` : "no placeholders to restore"}>
            <TextBox>{r.answer}</TextBox>
            {r.restore && r.restore.warnings.length > 0 && <Callout tone="warn">{r.restore.warnings.join(" ")}</Callout>}
          </Step>
        </>
      )}
    </LogCard>
  );
}

export default function PipelineLog({ turns, onBack }: { turns: LogTurn[]; onBack: () => void }) {
  const prevSets: Set<string>[] = [];
  let acc = new Set<string>();
  turns.forEach((t) => {
    prevSets.push(new Set(acc));
    if (t.result) acc = new Set(t.result.ledger.revealed.map((x) => `${x.category}|${x.value.toLowerCase()}`));
  });

  function download() {
    const data = turns.filter((t) => t.result).map((t) => ({ at: t.at, ...t.result }));
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `sapg-log-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <div className="mx-auto w-full max-w-5xl px-4 pb-10 pt-8 md:px-6">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="mb-1 text-2xl font-semibold">Pipeline log</h2>
          <p className="max-w-xl text-sm text-muted-foreground">
            Every message, step by step: what the employee wrote, what the gateway found, what it decided, what the chatbot received and what came back.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={onBack} className="cursor-pointer"><ArrowLeft aria-hidden /> Back to chat</Button>
          <Button variant="outline" size="sm" onClick={download} disabled={!turns.some((t) => t.result)} className="cursor-pointer">
            <Download aria-hidden /> Download JSON
          </Button>
        </div>
      </div>
      <div className="mb-6 flex flex-wrap gap-2 text-xs">
        <span className="hl hl-pseudonymize">pseudonymized</span>
        <span className="hl hl-generalize">generalized</span>
        <span className="hl hl-block">blocked</span>
        <span className="hl hl-ledger">quasi-identifier</span>
      </div>
      {turns.length === 0 ? (
        <Note>No messages yet. Send something from the chat.</Note>
      ) : (
        [...turns].map((t, i) => ({ t, prev: prevSets[i] })).reverse().map(({ t, prev }) => <TurnLog key={t.id} t={t} prevRevealed={prev} />)
      )}
    </div>
  );
}
