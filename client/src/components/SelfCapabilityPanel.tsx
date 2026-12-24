import { RefreshCcw, ShieldCheck, Wrench } from "lucide-react";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

type CapabilityTool = { name: string; description: string; risk: string; state: string };
type CapabilityReport = {
  summary: string;
  scannedAt: string;
  readOnly: boolean;
  tools: CapabilityTool[];
  serviceSurfaces: Array<{ id: string; label: string; sourcePath: string; mode: string; state: string }>;
  structure: Array<{ path: string; present: boolean; files: number; directories: number; skippedSensitiveEntries: number; truncated: boolean }>;
  limitations: readonly string[];
  health: {
    state: string;
    checkedAt: string;
    integration: { localMode: boolean; openCode: string; freeLlmApi: string; chatReady: boolean };
    browserUseMcp: string;
    watchdog: { state: string; pid: number | null; rollbackRequired: boolean; serviceStatuses: Partial<Record<string, string>>; restartCounts: Partial<Record<string, number>> };
    memory: { mode: string; enabled: boolean; searchable: boolean; failClosed: boolean; reconciliationStatus: string; canonicalSqliteAvailable: boolean };
  };
};

type SelfCapabilityPanelProps = {
  report?: CapabilityReport;
  loading: boolean;
  error?: string;
  onRefresh: () => void;
  refreshing?: boolean;
};

function stateClass(state: string) {
  if (["healthy", "present", "connected", "running"].includes(state)) return "border-emerald-300/25 bg-emerald-300/10 text-emerald-200";
  if (["degraded", "stale", "unauthorized", "unavailable", "missing", "configured_unverified", "pending", "needs_auth", "failed"].includes(state)) return "border-amber-300/25 bg-amber-300/10 text-amber-100";
  return "border-slate-300/15 bg-slate-300/10 text-slate-300";
}

function titleCase(value: string) {
  return value.replaceAll("_", " ").replace(/\b\w/g, letter => letter.toUpperCase());
}

function toolStateLabel(state: string) {
  if (state === "configured_unverified") return "Configured · live status unverified";
  if (state === "connected") return "MCP connected · invocation unverified";
  if (state === "pending") return "MCP starting";
  if (state === "needs_auth") return "Authentication needed";
  if (state === "unavailable") return "Unavailable in active session";
  return "Registered";
}

export default function SelfCapabilityPanel({ report, loading, error, onRefresh, refreshing }: SelfCapabilityPanelProps) {
  if (loading && !report) {
    return <section className="ryze-glass rounded-[1.5rem] p-6"><p className="text-sm text-slate-400">Ryze is inspecting its registered tools and bounded local status…</p></section>;
  }
  if (error && !report) {
    return <section className="ryze-glass rounded-[1.5rem] border-rose-300/20 p-6"><p className="text-sm text-rose-200">Capability inspection could not be completed: {error}</p><Button variant="outline" onClick={onRefresh} className="mt-4"><RefreshCcw className="mr-2 size-4" /> Try again</Button></section>;
  }
  if (!report) return null;

  return (
    <div className="space-y-5">
      <section className="ryze-glass rounded-[1.5rem] border-cyan-300/15 bg-cyan-300/[0.04] p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-cyan-300">WP-6 · Self-capability inspection</p>
            <h1 className="mt-2 text-3xl font-semibold tracking-[-0.035em] text-white">What Ryze can do right now</h1>
            <p className="mt-3 max-w-3xl text-sm leading-6 text-slate-400">{report.summary}</p>
          </div>
          <div className="flex items-center gap-2">
            <Badge className={stateClass(report.health.state)}>{titleCase(report.health.state)}</Badge>
            <Button variant="outline" onClick={onRefresh} disabled={refreshing} className="border-white/10 text-slate-200">
              <RefreshCcw className={refreshing ? "mr-2 size-4 animate-spin" : "mr-2 size-4"} /> Refresh
            </Button>
          </div>
        </div>
        <div className="mt-5 grid gap-3 sm:grid-cols-3">
          <Metric label="Ryze and configured tools" value={report.tools.length} />
          <Metric label="Service surfaces" value={`${report.serviceSurfaces.filter(surface => surface.state === "present").length}/${report.serviceSurfaces.length}`} />
          <Metric label="Read-only scan" value={report.readOnly ? "Yes" : "No"} />
        </div>
        <p className="mt-4 text-[11px] text-slate-500">Scanned {new Date(report.scannedAt).toLocaleString()} · Health checked {new Date(report.health.checkedAt).toLocaleString()}</p>
      </section>

      <section className="grid gap-5 xl:grid-cols-2">
        <Panel title="Tools and configuration status" icon={<Wrench className="size-4 text-cyan-300" />}>
          <div className="space-y-3">
            {report.tools.map(tool => <div key={tool.name} className="rounded-xl border border-white/[0.07] bg-black/20 p-3"><div className="flex flex-wrap items-center gap-2"><p className="font-mono text-xs text-cyan-100">{tool.name}</p><Badge className={stateClass(tool.risk)}>{tool.risk}</Badge><Badge className={stateClass(tool.state)}>{toolStateLabel(tool.state)}</Badge></div><p className="mt-1 text-xs leading-5 text-slate-400">{tool.description}</p></div>)}
            {!report.tools.length ? <p className="text-sm text-slate-500">No registered Ryze tools or configured external MCP tools were found.</p> : null}
          </div>
        </Panel>
        <Panel title="Current service status" icon={<ShieldCheck className="size-4 text-emerald-300" />}>
          <div className="space-y-2 text-xs">
            <StatusRow label="OpenCode" value={report.health.integration.openCode} />
            <StatusRow label="Browser Use MCP" value={report.health.browserUseMcp} />
            <StatusRow label="FreeLLMAPI" value={report.health.integration.freeLlmApi} />
            <StatusRow label="Chat ready" value={report.health.integration.chatReady ? "yes" : "no"} />
            <StatusRow label="Watchdog" value={report.health.watchdog.state} />
            <StatusRow label="Memory provider" value={report.health.memory.reconciliationStatus} />
          </div>
          {report.health.watchdog.rollbackRequired ? <p className="mt-3 rounded-lg border border-rose-300/20 bg-rose-300/10 p-2 text-xs text-rose-200">The watchdog reports that rollback attention is required.</p> : null}
        </Panel>
      </section>

      <section className="grid gap-5 xl:grid-cols-2">
        <Panel title="Known service surfaces">
          <div className="space-y-2">{report.serviceSurfaces.map(surface => <div key={surface.id} className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.07] bg-black/20 px-3 py-2.5"><div><p className="text-xs text-slate-200">{surface.label}</p><p className="mt-1 text-[11px] text-slate-500">{surface.mode}</p></div><Badge className={stateClass(surface.state)}>{surface.state}</Badge></div>)}</div>
        </Panel>
        <Panel title="Allowlisted structure">
          <div className="space-y-2">{report.structure.map(entry => <div key={entry.path} className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.07] bg-black/20 px-3 py-2.5"><div><p className="font-mono text-xs text-slate-200">{entry.path}</p><p className="mt-1 text-[11px] text-slate-500">{entry.present ? `${entry.files} files · ${entry.directories} folders` : "not present"}</p></div>{entry.skippedSensitiveEntries ? <Badge className="border-cyan-300/20 bg-cyan-300/10 text-cyan-100">{entry.skippedSensitiveEntries} sensitive names skipped</Badge> : null}</div>)}</div>
        </Panel>
      </section>

      <section className="ryze-glass rounded-[1.5rem] border-amber-300/15 bg-amber-300/[0.03] p-5">
        <p className="text-sm font-semibold text-amber-100">What this does not mean</p>
        <ul className="mt-3 grid gap-2 text-xs leading-5 text-slate-400 sm:grid-cols-2">{report.limitations.map(limitation => <li key={limitation} className="rounded-lg border border-white/[0.06] bg-black/15 px-3 py-2">{limitation}</li>)}</ul>
      </section>
    </div>
  );
}

function Panel({ title, icon, children }: { title: string; icon?: ReactNode; children: ReactNode }) {
  return <section className="ryze-glass rounded-[1.5rem] p-5"><div className="mb-4 flex items-center gap-2 text-sm font-semibold text-slate-100">{icon}{title}</div>{children}</section>;
}

function StatusRow({ label, value }: { label: string; value: string }) {
  return <div className="flex items-center justify-between gap-3 rounded-lg border border-white/[0.06] bg-black/15 px-3 py-2"><span className="text-slate-400">{label}</span><Badge className={stateClass(value)}>{titleCase(value)}</Badge></div>;
}

function Metric({ label, value }: { label: string; value: string | number }) {
  return <div className="rounded-xl border border-white/[0.07] bg-black/20 p-3"><p className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500">{label}</p><p className="mt-1 text-lg font-semibold text-white">{value}</p></div>;
}
