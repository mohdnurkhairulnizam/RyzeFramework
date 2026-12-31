import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { trpc } from "@/lib/trpc";
import { CheckCircle2, ChevronLeft, ChevronRight, History, Loader2, Search, ShieldAlert, Sparkles, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

type Source = "ecc" | "public";

function shortHash(value?: string | null) {
  return value ? `${value.slice(0, 12)}…${value.slice(-8)}` : "—";
}

function statusClass(status: string) {
  if (["active", "approved", "validated"].includes(status)) return "border-emerald-400/25 bg-emerald-400/10 text-emerald-200";
  if (["blocked", "disabled", "rolled_back", "retired"].includes(status)) return "border-rose-400/25 bg-rose-400/10 text-rose-200";
  return "border-amber-300/25 bg-amber-300/10 text-amber-100";
}

export default function SkillCatalogPanel() {
  const utils = trpc.useUtils();
  const [source, setSource] = useState<Source>("ecc");
  const [category, setCategory] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);
  const [selectedRevisionId, setSelectedRevisionId] = useState<string | null>(null);
  const [historySkillId, setHistorySkillId] = useState<string | null>(null);
  const [rollbackTarget, setRollbackTarget] = useState("");
  const [gapDraft, setGapDraft] = useState<Record<string, string>>({});

  const catalog = trpc.ryze.skillCatalogBrowse.useQuery({ source, category: category || undefined, search: query.trim() || undefined, page, pageSize: 20 });
  const detail = trpc.ryze.skillCatalogItem.useQuery({ source, id: selectedEntryId ?? "" }, { enabled: Boolean(selectedEntryId) });
  const tree = trpc.ryze.skillTree.useQuery();
  const review = trpc.ryze.skillCatalogProposalReview.useQuery({ revisionId: selectedRevisionId ?? "" }, { enabled: Boolean(selectedRevisionId) });
  const history = trpc.ryze.skillTreeHistory.useQuery({ skillId: historySkillId ?? "" }, { enabled: Boolean(historySkillId) });
  const gapProposals = trpc.ryze.capabilityGapProposals.useQuery();
  const coreSkills = trpc.ryze.coreSkillsList.useQuery();

  const refresh = async () => {
    await Promise.all([catalog.refetch(), tree.refetch(), gapProposals.refetch(), coreSkills.refetch(), utils.ryze.skillRegistryInspection.invalidate()]);
  };
  const addProposal = trpc.ryze.addSkillCatalogProposal.useMutation({
    onSuccess: async record => { setSelectedRevisionId(record.id); await refresh(); toast.success("A new immutable draft is ready for owner review."); },
    onError: error => toast.error(error.message),
  });
  const validate = trpc.ryze.validateSkillCatalogProposal.useMutation({ onSuccess: refresh, onError: error => toast.error(error.message) });
  const approve = trpc.ryze.approveSkillCatalogProposal.useMutation({ onSuccess: refresh, onError: error => toast.error(error.message) });
  const activate = trpc.ryze.activateSkillCatalogProposal.useMutation({ onSuccess: refresh, onError: error => toast.error(error.message) });
  const disable = trpc.ryze.skillTreeDisable.useMutation({ onSuccess: refresh, onError: error => toast.error(error.message) });
  const rollback = trpc.ryze.skillTreeRollback.useMutation({ onSuccess: refresh, onError: error => toast.error(error.message) });
  const prepareGapDraft = trpc.ryze.prepareCapabilityGapSkillDraft.useMutation({
    onSuccess: async record => { setSelectedRevisionId(record.id); setGapDraft({}); await refresh(); toast.success("Capability-gap draft prepared for owner review."); },
    onError: error => toast.error(error.message),
  });
  const registerCore = trpc.ryze.coreSkillsRegister.useMutation({
    onSuccess: async result => { await refresh(); toast.success(`Core skills registered: ${result.created} new, ${result.unchanged} unchanged.`); },
    onError: error => toast.error(error.message),
  });

  const entries = catalog.data?.entries ?? [];
  const selected = detail.data;
  const revisions = tree.data ?? [];
  const selectedRevision = revisions.find(revision => revision.id === selectedRevisionId);
  const reviewInputContract = review.data?.inputContract as Record<string, unknown> | undefined;
  const rollbackCandidates = revisions.filter(revision => revision.skillId === historySkillId && ["monitored", "active"].includes(revision.status));

  const setCatalogSource = (next: Source) => {
    setSource(next); setCategory(""); setPage(1); setSelectedEntryId(null);
  };

  return (
    <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 text-slate-100 sm:px-6 lg:px-8">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.22em] text-cyan-200">Owner-controlled skills</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight">Catalogs &amp; skill tree</h1>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-400">Browse pinned ECC and Public API metadata. A catalog item is never installed or executed automatically. Approval and activation are separate owner actions, and each revision keeps its own content hash and history.</p>
        </div>
        <Button variant="outline" onClick={() => void refresh()} disabled={catalog.isFetching || tree.isFetching}><Sparkles className="mr-2 size-4" />Refresh</Button>
      </header>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.1fr)_minmax(360px,0.9fr)]">
        <section className="ryze-glass space-y-4 rounded-2xl p-4 sm:p-5">
          <div className="flex flex-wrap items-center gap-2">
            <Button variant={source === "ecc" ? "default" : "outline"} onClick={() => setCatalogSource("ecc")}>/catalog_ECC</Button>
            <Button variant={source === "public" ? "default" : "outline"} onClick={() => setCatalogSource("public")}>/catalog_Public</Button>
            <span className="ml-auto text-xs text-slate-500">{catalog.data?.total ?? 0} matches</span>
          </div>
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_220px]">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-500" />
              <Input className="pl-9" value={query} placeholder="Search name, purpose or category" onChange={event => { setQuery(event.target.value); setPage(1); }} />
            </div>
            <select className="h-10 rounded-md border border-white/10 bg-slate-950 px-3 text-sm text-slate-200" value={category} onChange={event => { setCategory(event.target.value); setPage(1); }}>
              <option value="">All categories</option>
              {(catalog.data?.categories ?? []).map(value => <option key={value} value={value}>{value}</option>)}
            </select>
          </div>
          <div className="rounded-xl border border-white/10 bg-slate-950/40 px-3 py-2 text-xs leading-5 text-slate-400">
            Source version: <span className="font-mono text-slate-300">{catalog.data?.sourceVersion ?? "loading…"}</span>
            <span className="ml-3">Catalog read-only; provider calls: 0</span>
          </div>
          {source === "public" && <div className="rounded-xl border border-amber-300/20 bg-amber-300/[0.05] p-3 text-xs leading-5 text-amber-100"><ShieldAlert className="mr-2 inline size-4" />Public API entries are documentation-only. No generic network permission is granted; a provider-specific fixed adapter must be separately built and reviewed before it can be used.</div>}
          <div className="max-h-[520px] space-y-2 overflow-y-auto pr-1">
            {catalog.isLoading ? <div className="flex items-center gap-2 py-8 text-sm text-slate-400"><Loader2 className="size-4 animate-spin" />Loading the local snapshot…</div> : null}
            {entries.map(entry => (
              <button key={entry.id} onClick={() => setSelectedEntryId(entry.id)} className={`w-full rounded-xl border p-3 text-left transition ${selectedEntryId === entry.id ? "border-cyan-300/40 bg-cyan-300/[0.07]" : "border-white/10 bg-white/[0.02] hover:border-white/20"}`}>
                <div className="flex flex-wrap items-center gap-2"><span className="font-medium text-white">{entry.name}</span><Badge variant="outline">{entry.category}</Badge><Badge className={statusClass(entry.activationMode)}>{entry.activationMode.replaceAll("_", " ")}</Badge></div>
                <p className="mt-2 line-clamp-3 text-sm leading-5 text-slate-400">{entry.description}</p>
              </button>
            ))}
            {!catalog.isLoading && entries.length === 0 && <p className="rounded-xl border border-dashed border-white/10 p-6 text-center text-sm text-slate-500">No matching catalog entries.</p>}
          </div>
          <div className="flex items-center justify-between border-t border-white/10 pt-3 text-xs text-slate-500">
            <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(value => Math.max(1, value - 1))}><ChevronLeft className="mr-1 size-4" />Previous</Button>
            <span>Page {catalog.data?.page ?? page} of {catalog.data?.pageCount ?? 1}</span>
            <Button size="sm" variant="outline" disabled={page >= (catalog.data?.pageCount ?? 1)} onClick={() => setPage(value => value + 1)}>Next<ChevronRight className="ml-1 size-4" /></Button>
          </div>
        </section>

        <section className="space-y-6">
          <div className="ryze-glass rounded-2xl p-4 sm:p-5">
            <h2 className="text-lg font-semibold">Selected catalog item</h2>
            {!selected ? <p className="mt-3 text-sm text-slate-500">Choose an item to inspect its purpose, source and compatibility.</p> : <div className="mt-4 space-y-3">
              <div className="flex flex-wrap items-center gap-2"><h3 className="text-base font-semibold">{selected.name}</h3><Badge variant="outline">{selected.source}</Badge><Badge className={statusClass(selected.activationMode)}>{selected.activationMode.replaceAll("_", " ")}</Badge></div>
              <p className="text-sm leading-6 text-slate-300">{selected.description}</p>
              <dl className="grid gap-2 rounded-xl bg-slate-950/50 p-3 text-xs sm:grid-cols-2">
                <div><dt className="text-slate-500">Category</dt><dd className="mt-1 text-slate-200">{selected.category}</dd></div>
                <div><dt className="text-slate-500">Requested permissions</dt><dd className="mt-1 text-slate-200">{selected.requestedPermissions.join(", ") || "None — adapter review required"}</dd></div>
                <div><dt className="text-slate-500">Dependencies</dt><dd className="mt-1 text-slate-200">{selected.dependencies.length ? selected.dependencies.join(", ") : "None declared"}</dd></div>
                <div><dt className="text-slate-500">Network</dt><dd className="mt-1 text-slate-200">{selected.requiresNetwork ? "Required by the source capability; not enabled" : "Not required for declarative guidance"}</dd></div>
                <div className="sm:col-span-2"><dt className="text-slate-500">Source version / hash</dt><dd className="mt-1 break-all font-mono text-slate-200">{selected.sourceVersion} / {selected.sourceHash}</dd></div>
                <div className="sm:col-span-2"><dt className="text-slate-500">Compatibility</dt><dd className="mt-1 text-slate-300">{selected.compatibility}</dd></div>
              </dl>
              <a href={selected.sourceUrl} target="_blank" rel="noreferrer" className="text-xs text-cyan-200 underline">Open cited source documentation</a>
              <div>
                <Button disabled={selected.activationMode === "catalog_only" || addProposal.isPending} onClick={() => addProposal.mutate({ source, itemId: selected.id })}>
                  {addProposal.isPending ? <Loader2 className="mr-2 size-4 animate-spin" /> : null}Prepare immutable draft for review
                </Button>
                {selected.activationMode === "catalog_only" && <p className="mt-2 text-xs text-slate-500">This overview is informational and cannot be activated as a standalone skill.</p>}
              </div>
            </div>}
          </div>

          <div className="ryze-glass rounded-2xl p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-semibold">Review &amp; approval</h2><Badge className={statusClass(selectedRevision?.status ?? "proposed")}>{selectedRevision?.status ?? "select a draft"}</Badge></div>
            {!selectedRevisionId ? <p className="mt-3 text-sm text-slate-500">Preparing a catalog entry creates a new version; it does not approve or activate it.</p> : review.data ? <div className="mt-4 space-y-3">
              <div className="grid gap-2 rounded-xl bg-slate-950/50 p-3 text-xs sm:grid-cols-2">
                <div><span className="text-slate-500">Skill</span><p className="mt-1 text-slate-200">{review.data.name} · {review.data.revision}</p></div>
                <div><span className="text-slate-500">Purpose</span><p className="mt-1 text-slate-200">{review.data.description}</p></div>
                <div><span className="text-slate-500">Source snapshot/hash</span><p className="mt-1 break-all font-mono text-slate-200">{review.data.sourceVersion} / {shortHash(review.data.sourceHash)}</p></div>
                <div><span className="text-slate-500">Exact content hash</span><p className="mt-1 break-all font-mono text-slate-200">{review.data.contentHash}</p></div>
                <div><span className="text-slate-500">Permissions / dependencies</span><p className="mt-1 text-slate-200">{review.data.permissions.join(", ") || "None"} / {review.data.dependencies.join(", ") || "None"}</p></div>
                <div><span className="text-slate-500">Validation / rollback predecessor</span><p className="mt-1 text-slate-200">{review.data.validationStatus} / {review.data.previousRevision ?? "none"}</p></div>
                <div className="sm:col-span-2"><span className="text-slate-500">Compatibility / network</span><p className="mt-1 text-slate-200">{String(reviewInputContract?.compatibility ?? "—")} · Network: {String(reviewInputContract?.requiresNetwork ?? false)}</p></div>
              </div>
              <div><p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Exact proposed guidance (review before approval)</p><Textarea readOnly value={review.data.instructionContent} className="min-h-24 font-mono text-xs" /></div>
              {selectedRevision?.status === "proposed" && <Button onClick={() => validate.mutate({ revisionId: selectedRevision.id, contentHash: selectedRevision.contentHash })} disabled={validate.isPending}>{validate.isPending ? "Validating…" : "Run static validation"}</Button>}
              {selectedRevision?.status === "validated" && <Button onClick={() => { if (window.confirm(`Approve exactly revision ${selectedRevision.revision} with content hash ${selectedRevision.contentHash}?`)) approve.mutate({ revisionId: selectedRevision.id, contentHash: selectedRevision.contentHash }); }} disabled={approve.isPending}>Approve exact revision</Button>}
              {selectedRevision?.status === "approved" && selectedRevision.activationMode === "declarative" && <Button onClick={() => { if (window.confirm(`Activate ${selectedRevision.name} ${selectedRevision.revision} as bounded read-only guidance?`)) activate.mutate({ revisionId: selectedRevision.id, contentHash: selectedRevision.contentHash }); }} disabled={activate.isPending}>Activate approved guidance</Button>}
              {selectedRevision?.status === "approved" && selectedRevision.activationMode !== "declarative" && <p className="rounded-lg border border-amber-300/20 p-3 text-xs text-amber-100">Approved for catalog tracking only. A fixed adapter is required before activation; this revision cannot run or call external services.</p>}
            </div> : <p className="mt-3 text-sm text-slate-500">Loading the owner-scoped review copy…</p>}
          </div>
        </section>
      </div>

      <section className="grid gap-4 lg:grid-cols-2">
        <div className="ryze-glass rounded-2xl p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div><h2 className="text-lg font-semibold">Core skills</h2><p className="mt-1 text-xs text-slate-500">Protected operational guidance pinned in source. Registered as proposed; activation still needs your exact approval.</p></div>
            <Button size="sm" variant="outline" onClick={() => registerCore.mutate()} disabled={registerCore.isPending}>{registerCore.isPending ? "Registering…" : "Register / refresh"}</Button>
          </div>
          <div className="mt-3 space-y-2">
            {(coreSkills.data ?? []).map(skill => <div key={skill.skillId} className="rounded-xl border border-white/10 bg-slate-950/40 p-3 text-xs">
              <div className="flex flex-wrap items-center gap-2"><span className="font-medium text-white">{skill.name}</span><Badge className={statusClass(skill.latestRevision?.status ?? "proposed")}>{skill.registered ? (skill.latestRevision?.status ?? "registered") : "not registered"}</Badge>{skill.latestRevision ? <Badge variant="outline">{skill.latestRevision.revision}</Badge> : null}</div>
              <p className="mt-1 text-slate-400">{skill.description}</p>
              <p className="mt-1 break-all font-mono text-[10px] text-slate-500">{skill.skillId} · expected {shortHash(skill.expectedContentHash)}</p>
            </div>)}
          </div>
        </div>
        <div className="ryze-glass rounded-2xl p-4 sm:p-5">
          <div><h2 className="text-lg font-semibold">Capability-gap proposals</h2><p className="mt-1 text-xs text-slate-500">Approved capability-gap corrections create proposal-only entries. Write bounded plain-text guidance to prepare a declarative L0_READ draft for review.</p></div>
          <div className="mt-3 space-y-3">
            {(gapProposals.data ?? []).length === 0 ? <p className="rounded-xl border border-dashed border-white/10 p-4 text-center text-xs text-slate-500">No capability-gap proposals yet.</p> : (gapProposals.data ?? []).map(proposal => <div key={proposal.proposalRevisionId} className="rounded-xl border border-white/10 bg-slate-950/40 p-3 text-xs">
              <div className="flex flex-wrap items-center gap-2"><span className="font-medium text-white">{proposal.name}</span><Badge variant="outline">{proposal.status}</Badge></div>
              <p className="mt-1 text-slate-400">{proposal.description}</p>
              <Textarea className="mt-2 min-h-20 text-xs" placeholder="Plain-text guidance for this skill (20–3600 characters). A read-only boundary clause is appended automatically." value={gapDraft[proposal.proposalRevisionId] ?? ""} onChange={event => setGapDraft(previous => ({ ...previous, [proposal.proposalRevisionId]: event.target.value }))} />
              <Button size="sm" className="mt-2" disabled={prepareGapDraft.isPending || (gapDraft[proposal.proposalRevisionId] ?? "").trim().length < 20} onClick={() => prepareGapDraft.mutate({ proposalRevisionId: proposal.proposalRevisionId, instructionContent: (gapDraft[proposal.proposalRevisionId] ?? "").trim() })}>{prepareGapDraft.isPending ? "Preparing…" : "Prepare draft for review"}</Button>
            </div>)}
          </div>
        </div>
      </section>

      <section className="ryze-glass rounded-2xl p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-semibold">/skill_tree</h2><p className="mt-1 text-xs text-slate-500">SQLite is authoritative. Approved content is immutable; updates are new revisions.</p></div><span className="text-xs text-slate-500">{revisions.length} stored revisions</span></div>
        <div className="mt-4 grid gap-3 lg:grid-cols-2">
          {revisions.map(revision => <article key={revision.id} className="rounded-xl border border-white/10 bg-slate-950/40 p-3">
            <div className="flex flex-wrap items-center gap-2"><h3 className="font-medium text-white">{revision.name}</h3><Badge className={statusClass(revision.status)}>{revision.status}</Badge><Badge variant="outline">{revision.revision}</Badge><Badge variant="outline">{revision.activationMode.replaceAll("_", " ")}</Badge></div>
            <p className="mt-2 text-sm text-slate-400">{revision.description}</p>
            <p className="mt-2 break-all font-mono text-[10px] text-slate-500">{revision.skillId} · {shortHash(revision.contentHash)} · source {shortHash(revision.sourceHash)}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => setSelectedRevisionId(revision.id)}>Inspect</Button>
              <Button size="sm" variant="outline" onClick={() => setHistorySkillId(revision.skillId)}><History className="mr-1 size-3.5" />History</Button>
              {revision.status === "active" && <Button size="sm" variant="outline" onClick={() => { if (window.confirm(`Disable ${revision.name}? Its guidance will stop being included in Ryze prompts.`)) disable.mutate({ skillId: revision.skillId }); }} disabled={disable.isPending}><Trash2 className="mr-1 size-3.5" />Disable</Button>}
            </div>
          </article>)}
          {revisions.length === 0 && <p className="rounded-xl border border-dashed border-white/10 p-6 text-center text-sm text-slate-500">No catalog skill revisions yet.</p>}
        </div>
        {historySkillId && <div className="mt-5 rounded-xl border border-cyan-300/15 bg-cyan-300/[0.03] p-4">
          <div className="flex items-center justify-between"><h3 className="font-semibold">Revision history · {historySkillId}</h3><Button size="sm" variant="ghost" onClick={() => setHistorySkillId(null)}>Close</Button></div>
          <div className="mt-3 space-y-2">{(history.data ?? []).map(event => <div key={event.id} className="flex flex-wrap items-center gap-2 rounded-lg bg-slate-950/60 p-2 text-xs"><Badge variant="outline">{event.action}</Badge><span className="font-mono text-slate-300">{event.revision}</span><span className="text-slate-500">{new Date(event.createdAt).toLocaleString()}</span><span className="text-slate-400">{JSON.stringify(event.detail)}</span></div>)}</div>
          <div className="mt-4 flex flex-wrap items-center gap-2"><select className="h-9 rounded-md border border-white/10 bg-slate-950 px-2 text-xs" value={rollbackTarget} onChange={event => setRollbackTarget(event.target.value)}><option value="">Select known-good target</option>{rollbackCandidates.filter(revision => revision.status === "monitored").map(revision => <option key={revision.id} value={revision.revision}>{revision.revision} · {revision.status} · {revision.name}</option>)}</select><Button size="sm" variant="outline" disabled={!rollbackTarget || !rollbackCandidates.some(revision => revision.status === "active")} onClick={() => { if (window.confirm(`Roll back to ${rollbackTarget}? The current version will remain in history.`)) rollback.mutate({ skillId: historySkillId, targetRevision: rollbackTarget }); }}>Rollback to selected version</Button></div>
          {rollbackCandidates.some(revision => revision.status === "active") && rollbackTarget && rollbackCandidates.find(revision => revision.revision === rollbackTarget)?.status !== "monitored" && <p className="mt-2 text-xs text-amber-100">Choose a prior monitored version; the active version cannot be its own rollback target.</p>}
        </div>}
      </section>

      <footer className="rounded-xl border border-white/10 bg-white/[0.02] p-4 text-xs leading-5 text-slate-500">
        Commands: <code>/catalog_ECC</code>, <code>/catalog_ECC &lt;category&gt; [page]</code>, <code>/catalog_ECC search &lt;words&gt;</code>; matching <code>/catalog_Public</code>; <code>/catalog_item &lt;item-id&gt;</code>; <code>/skill_tree</code>, <code>/skill_tree inspect &lt;skill-id&gt;</code>, <code>/skill_tree history &lt;skill-id&gt;</code>, <code>/skill_tree rollback &lt;skill-id&gt; to &lt;revision&gt;</code>, and <code>/skill_tree disable &lt;skill-id&gt;</code>. Catalog commands are owner-only; approval is dashboard-only.
      </footer>
    </main>
  );
}
