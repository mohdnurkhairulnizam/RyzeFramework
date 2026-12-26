import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  HardDrive,
  Loader2,
  RefreshCcw,
  ShieldCheck,
  Square,
  Zap,
} from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";

export type OperatingProfile = "BALANCE" | "PERFORMANCE" | "FAST";
export type PreferenceValue = string | number | boolean | null;
export type LocalAiPreferences = {
  selectionProfile: OperatingProfile;
  selectedModelId: string | null;
  automaticSwitchingEnabled: boolean;
  fastMinimumQualityScore: number | null;
  fastMinimumReliabilityScore: number | null;
  maxPeakRamMb: number | null;
  maxCpuUtilizationPercent: number | null;
  scoringWeights: { quality: number; speed: number; ramEfficiency: number; reliability: number; startup: number };
};
export type LocalAiControlSnapshot = {
  runtime: {
    engine: string;
    status: string;
    apiBase: string | null;
    loopbackOnly: boolean;
    activeModel: string | null;
    managerAvailable: boolean;
    managerError: string | null;
    runtimeInstalled: boolean | null;
    runtimeSha256: string | null;
    cpuOnly: boolean | null;
  };
  provider: {
    online: { id: string; health: string };
    local: { id: string; health: string; modelIds: string[] };
    hybridConfigured: boolean;
    lastActualProvider: string | null;
    lastRoute: null | { occurredAt?: number | string; route?: string; requestedProvider?: string; actualProvider?: string; fallbackReason?: string | null };
  };
  resources: { totalRamMb: number; freeRamMb: number; cpuCount: number; source: string };
  models: Array<{
    modelId: string;
    displayName: string;
    modelPath: string;
    fileSha256: string;
    compatibilityStatus: string;
    sizeBytes: number;
    modelFamily?: string | null;
    parameterCount?: number | null;
    quantization?: string | null;
    contextCapacity?: number | null;
    lastCompatibilityRuntimeVersion?: string | null;
    lastCompatibilityCheckedAt?: number | null;
    knownLimitations?: string[];
  }>;
  benchmarkRuns: Array<{
    benchmarkId: string;
    modelId: string;
    status: string;
    verified: boolean;
    startedAt: number | string;
    completedAt?: number | string | null;
    metrics?: unknown;
    taskResults?: unknown;
    overallScore?: number | null;
  }>;
  preferences: LocalAiPreferences | null;
};
export type LocalAiRecommendation = null | {
  status?: string;
  profile?: OperatingProfile;
  explanation?: string;
  recommendation?: { modelId: string; benchmarkId: string; metrics?: unknown; dimensions?: Record<string, number>; overallScore?: number } | null;
  ranked?: Array<{ modelId: string; benchmarkId: string; metrics?: unknown; dimensions?: Record<string, number>; overallScore?: number }>;
  excluded?: Array<{ modelId: string | null; benchmarkId: string | null; reason: string }>;
};

export type LocalAiOperation = "refresh" | "discoverModels" | "saveProfile" | "activateModel" | "stopRuntime" | "runBenchmark" | "runHybridTextTest" | "updatePreference";
export interface LocalAiControlCenterProps {
  snapshot?: LocalAiControlSnapshot;
  recommendation?: LocalAiRecommendation;
  pending?: Partial<Record<LocalAiOperation, boolean>>;
  errors?: Partial<Record<LocalAiOperation, string>>;
  results?: { hybridTextTest?: { provider?: string; model?: string; output?: string; error?: string; completedAt?: string } };
  onRefresh?: () => void | Promise<void>;
  onDiscoverModels?: () => void | Promise<void>;
  onSaveProfile?: (profile: OperatingProfile) => void | Promise<void>;
  onActivateModel?: (modelId: string) => void | Promise<void>;
  onStopRuntime?: () => void | Promise<void>;
  onRunBenchmark?: (modelId: string) => void | Promise<void>;
  onRunHybridTextTest?: (prompt: string) => void | Promise<void>;
  onUpdatePreference?: (key: string, value: PreferenceValue) => void | Promise<void>;
}

const profiles: OperatingProfile[] = ["BALANCE", "PERFORMANCE", "FAST"];
const outputLimit = 6_000;
const benchmarkMetricDefinitions: Array<{ key: string; label: string; unit?: string }> = [
  { key: "qualityScore", label: "Quality", unit: "/100" },
  { key: "firstTokenLatencyMs", label: "First token", unit: " ms" },
  { key: "tokensPerSecond", label: "Tokens/s" },
  { key: "peakRamMb", label: "Peak RAM", unit: " MB" },
  { key: "cpuUtilizationPercent", label: "CPU", unit: "%" },
  { key: "reliabilityScore", label: "Reliability" },
  { key: "startupDurationMs", label: "Startup", unit: " ms" },
];

export default function LocalAiControlCenter({
  snapshot,
  recommendation,
  pending = {},
  errors = {},
  results,
  onRefresh,
  onDiscoverModels,
  onSaveProfile,
  onActivateModel,
  onStopRuntime,
  onRunBenchmark,
  onRunHybridTextTest,
  onUpdatePreference,
}: LocalAiControlCenterProps) {
  const models = snapshot?.models ?? [];
  const benchmarkRuns = snapshot?.benchmarkRuns ?? [];
  const [selectedModelId, setSelectedModelId] = useState("");
  const [profileDraft, setProfileDraft] = useState<OperatingProfile | "">(snapshot?.preferences?.selectionProfile ?? "");
  const [prompt, setPrompt] = useState("");
  useEffect(() => setProfileDraft(snapshot?.preferences?.selectionProfile ?? ""), [snapshot?.preferences?.selectionProfile]);
  useEffect(() => {
    if (!models.some(model => model.modelId === selectedModelId)) setSelectedModelId(models[0]?.modelId ?? "");
  }, [models, selectedModelId]);

  const runtime = snapshot?.runtime ?? { engine: "", status: "", apiBase: null, loopbackOnly: false, activeModel: null, managerAvailable: false, managerError: null, runtimeInstalled: null, runtimeSha256: null, cpuOnly: null };
  const provider = snapshot?.provider ?? { online: { id: "", health: "Not reported" }, local: { id: "", health: "Not reported", modelIds: [] }, hybridConfigured: false, lastActualProvider: null, lastRoute: null };
  const activeModel = runtime?.activeModel;
  const managerEvidenceReady = runtime.managerAvailable && runtime.runtimeInstalled === true && Boolean(runtime.runtimeSha256) && !runtime.managerError;
  const selectedModel = models.find(model => model.modelId === selectedModelId);
  const submitHybridTest = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = prompt.trim();
    if (trimmed.length >= 2 && onRunHybridTextTest && !pending.runHybridTextTest) void onRunHybridTextTest(trimmed);
  };
  const runForModel = (modelId: string) => benchmarkRuns.find(run => run.modelId === modelId);

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <section className="ryze-glass rounded-[1.5rem] border-cyan-300/15 bg-cyan-300/[0.035] p-5 sm:p-6" aria-labelledby="local-ai-heading">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="mb-2 inline-flex items-center gap-2 rounded-full border border-cyan-300/15 bg-cyan-300/[0.06] px-3 py-1 text-[10px] font-bold uppercase tracking-[0.18em] text-cyan-200"><span className="size-1.5 rounded-full bg-cyan-300" /> Local AI · owner controls</p>
            <h1 id="local-ai-heading" className="text-3xl font-semibold tracking-[-0.04em] text-white sm:text-4xl">Local AI Control Center</h1>
            <p className="mt-3 max-w-3xl text-sm leading-6 text-slate-400">Inspect the KoboldCpp runtime, managed model registry, preferences, and recorded benchmark evidence. No model is started, stopped, or switched automatically by this view.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => void onRefresh?.()} disabled={!onRefresh || pending.refresh} className="border-white/10 bg-white/[0.03] text-slate-200">{pending.refresh ? <Loader2 className="mr-2 size-4 animate-spin" /> : <RefreshCcw className="mr-2 size-4" />}Refresh</Button>
            <Button variant="outline" onClick={() => void onDiscoverModels?.()} disabled={!onDiscoverModels || pending.discoverModels} className="border-white/10 bg-white/[0.03] text-slate-200">{pending.discoverModels ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Activity className="mr-2 size-4" />}Discover models</Button>
          </div>
        </div>
        {errors.refresh ? <ErrorNote message={errors.refresh} /> : null}
        {errors.discoverModels ? <ErrorNote message={errors.discoverModels} /> : null}
        {!snapshot ? <p className="mt-4 rounded-xl border border-dashed border-white/10 p-4 text-xs text-slate-400">{pending.refresh ? "Loading local runtime status…" : "Local AI status has not been loaded."}</p> : (
          <>
            <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Runtime status">
              <StatusCard label="Engine" value={runtime.engine || "Not reported"} detail={`Status: ${runtime.status || "Not reported"}`} />
              <StatusCard label="Online provider" value={provider.online.health} detail={provider.online.id} />
              <StatusCard label="Local provider" value={provider.local.health} detail={`${provider.local.id} · ${provider.local.modelIds.length} runtime catalog item(s)`} />
              <StatusCard label="Manager" value={runtime.managerAvailable ? "Available" : "Unavailable"} detail={runtime.managerError ?? (runtime.runtimeInstalled === null ? "Install state not reported" : runtime.runtimeInstalled ? "Runtime installed" : "Runtime not installed")} />
              <StatusCard label="Loopback API" value={runtime.loopbackOnly ? "Loopback only" : "Loopback not confirmed"} detail={runtime.apiBase ?? "API base not reported"} />
              <StatusCard label="Active runtime model" value={runtime.activeModel ?? "None reported"} />
              <StatusCard label="Runtime binary" value={runtime.runtimeSha256 ? `${runtime.runtimeSha256.slice(0, 12)}…` : "Hash not reported"} detail={`CPU-only: ${runtime.cpuOnly === null ? "Not reported" : runtime.cpuOnly ? "Yes" : "No"}`} />
              <StatusCard label="Hybrid route" value={provider.hybridConfigured ? "Configured" : "Not configured"} detail={`Last actual provider: ${provider.lastActualProvider ?? "Not reported"}`} />
            </div>
            <section className="mt-4 grid gap-3 sm:grid-cols-3" aria-label="Host resource sample">
              <StatusCard label="Host RAM available" value={`${formatNumber(snapshot.resources.freeRamMb)} MB`} detail={`Total: ${formatNumber(snapshot.resources.totalRamMb)} MB`} />
              <StatusCard label="CPU cores" value={String(snapshot.resources.cpuCount)} detail="Host core count; utilization not measured" />
              <StatusCard label="Resource source" value="Host sample" detail={snapshot.resources.source} />
            </section>
            <p className="mt-2 text-[11px] leading-5 text-amber-100/70">Host operating-system memory and CPU inventory are not KoboldCpp process measurements. Process CPU and process RAM are not measured here.</p>
            <section className="mt-4 rounded-xl border border-white/[0.07] bg-black/20 p-3" aria-label="Latest route event">
              <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500">Latest route event</p>
              {provider.lastRoute ? <p className="mt-1 break-words text-xs text-slate-300">{provider.lastRoute.route ?? "Route not reported"} · requested {provider.lastRoute.requestedProvider ?? "not reported"} · actual {provider.lastRoute.actualProvider ?? provider.lastActualProvider ?? "not reported"}{provider.lastRoute.fallbackReason ? ` · fallback: ${provider.lastRoute.fallbackReason}` : ""}{provider.lastRoute.occurredAt ? ` · ${formatDate(provider.lastRoute.occurredAt)}` : ""}</p> : <p className="mt-1 text-xs text-slate-500">No route event reported.</p>}
            </section>
          </>
        )}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-300/15 bg-rose-300/[0.035] p-3">
          <div><p className="text-xs font-semibold text-rose-100">Stop local runtime</p><p className="mt-1 text-[11px] leading-5 text-slate-500">Requires a separate browser confirmation. This does not alter saved model selection.</p></div>
          <Button variant="outline" disabled={!onStopRuntime || pending.stopRuntime} onClick={() => { if (window.confirm("Stop the local KoboldCpp runtime now?")) void onStopRuntime?.(); }} className="border-rose-300/20 text-rose-100 hover:bg-rose-300/10">{pending.stopRuntime ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Square className="mr-2 size-3.5" />}Stop runtime</Button>
        </div>
        {errors.stopRuntime ? <ErrorNote message={errors.stopRuntime} /> : null}
      </section>

      <section className="grid gap-5 xl:grid-cols-2">
        <section className="ryze-glass rounded-[1.5rem] p-5 sm:p-6" aria-labelledby="profile-heading">
          <div className="flex items-center gap-2"><Zap className="size-4 text-cyan-300" /><h2 id="profile-heading" className="text-lg font-semibold text-white">Selection profile</h2></div>
          <p className="mt-2 text-xs leading-5 text-slate-500">Saving a profile updates only the selection preference; it does not activate a model or enable automatic switching.</p>
          <div className="mt-4 flex flex-wrap items-end gap-3">
            <label htmlFor="local-ai-profile" className="min-w-48 flex-1 text-xs text-slate-400">Profile<select id="local-ai-profile" value={profileDraft} onChange={event => setProfileDraft(event.target.value as OperatingProfile | "")} className="mt-1 h-10 w-full rounded-lg border border-white/10 bg-[#080c15] px-3 text-sm text-slate-200"><option value="">Select a profile</option>{profiles.map(profile => <option key={profile} value={profile}>{profile}</option>)}</select></label>
            <Button onClick={() => profileDraft && void onSaveProfile?.(profileDraft)} disabled={!profileDraft || !onSaveProfile || pending.saveProfile || profileDraft === snapshot?.preferences?.selectionProfile} className="bg-cyan-400 text-slate-950 hover:bg-cyan-300">{pending.saveProfile ? <Loader2 className="mr-2 size-4 animate-spin" /> : <ShieldCheck className="mr-2 size-4" />}Save profile</Button>
          </div>
          <p className="mt-3 text-[11px] text-slate-500">Saved profile: <span className="text-slate-300">{snapshot?.preferences?.selectionProfile ?? "Not reported"}</span></p>
          {errors.saveProfile ? <ErrorNote message={errors.saveProfile} /> : null}
        </section>
        <section className="ryze-glass rounded-[1.5rem] p-5 sm:p-6" aria-labelledby="recommendation-heading">
          <div className="flex flex-wrap items-center justify-between gap-3"><h2 id="recommendation-heading" className="text-lg font-semibold text-white">Recommendation evidence</h2><Badge className={statusClass(recommendation?.status ?? "no evidence")}>{recommendation?.status ?? "No evidence"}</Badge></div>
          {recommendation?.profile ? <p className="mt-3 text-xs text-slate-300">Profile: <strong className="text-cyan-200">{recommendation.profile}</strong></p> : null}
          {recommendation?.explanation ? <p className="mt-2 text-xs leading-5 text-slate-400">{recommendation.explanation}</p> : null}
          {recommendation?.ranked?.length ? <ol className="mt-3 space-y-2">{recommendation.ranked.slice(0, 5).map((entry, index) => <li key={`${entry.modelId}-${entry.benchmarkId}`} className="rounded-xl border border-white/[0.07] bg-black/20 p-3"><p className="text-xs font-semibold text-slate-100">#{index + 1} · {models.find(model => model.modelId === entry.modelId)?.displayName ?? entry.modelId}</p><p className="mt-1 text-[10px] text-slate-400">Benchmark {entry.benchmarkId} · overall score {entry.overallScore === undefined ? "Not measured" : formatNumber(entry.overallScore)}</p><MetricsLine value={entry.metrics} verified /></li>)}</ol> : <p className="mt-4 rounded-xl border border-dashed border-white/10 px-3 py-4 text-xs leading-5 text-slate-500">{recommendation ? "No ranked benchmark evidence was supplied." : "No recommendation evidence is available."}</p>}
          {recommendation?.excluded?.length ? <details className="mt-3 text-xs text-slate-400"><summary className="cursor-pointer">Excluded models ({recommendation.excluded.length})</summary><ul className="mt-2 space-y-1">{recommendation.excluded.slice(0, 10).map((item, index) => <li key={`${item.modelId ?? "none"}-${item.benchmarkId ?? index}`}>{item.modelId ?? "Unknown model"}: {item.reason}</li>)}</ul></details> : null}
        </section>
      </section>

      <section className="ryze-glass rounded-[1.5rem] p-5 sm:p-6" aria-labelledby="models-heading">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 id="models-heading" className="text-lg font-semibold text-white">Managed models & benchmark history</h2><p className="mt-1 text-xs leading-5 text-slate-500">Only supplied benchmark fields from verified runs are shown. Missing values are labeled not measured; unverified runs do not provide benchmark metrics here.</p></div><Badge className="border border-white/10 bg-white/[0.04] text-slate-300">{models.length} registered</Badge></div>
        <div className="mt-4 space-y-3">
          {models.map(model => {
            const run = runForModel(model.modelId);
            const isActive = activeModel === model.modelPath || activeModel === model.modelId || activeModel === model.displayName;
            const unverified = model.compatibilityStatus.toLowerCase() === "unverified";
            const activationEligible = isActivationVerified(model.compatibilityStatus) || unverified;
            const activationEnabled = managerEvidenceReady && activationEligible && Boolean(model.fileSha256);
            const activationLabel = unverified ? "Verify & activate" : "Activate";
            return <article key={model.modelId} className={`rounded-xl border p-3 ${selectedModelId === model.modelId ? "border-cyan-300/20 bg-cyan-300/[0.035]" : "border-white/[0.07] bg-black/15"}`}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1"><p className="break-words text-sm font-semibold text-slate-100">{model.displayName}</p><p className="mt-1 break-all font-mono text-[10px] text-slate-500">{model.modelPath}</p><p className="mt-1 break-all font-mono text-[10px] text-slate-600">SHA-256 {model.fileSha256}</p><div className="mt-2 flex flex-wrap gap-2"><Badge className={statusClass(model.compatibilityStatus)}>{model.compatibilityStatus}</Badge><Badge className="border border-white/10 bg-white/[0.04] text-slate-300">{formatBytes(model.sizeBytes)}</Badge>{model.modelFamily ? <Badge className="border border-white/10 bg-white/[0.04] text-slate-300">{model.modelFamily}</Badge> : null}{isActive ? <Badge className="border border-emerald-300/25 bg-emerald-300/10 text-emerald-200">Active</Badge> : null}</div></div>
                <div className="flex flex-wrap gap-2"><Button type="button" size="sm" variant="outline" aria-pressed={selectedModelId === model.modelId} onClick={() => setSelectedModelId(model.modelId)} className="h-8 border-white/10 px-2 text-[10px]">Select</Button><Button type="button" size="sm" onClick={() => { if (!activationEnabled) return; const confirmation = unverified ? `Verify ${model.displayName} using the temporary loopback KoboldCpp sidecar, then activate it on the main runtime?` : `Activate ${model.displayName}${activeModel && !isActive ? " and replace the currently active model" : ""}?`; if (!window.confirm(confirmation)) return; void onActivateModel?.(model.modelId); }} disabled={!onActivateModel || pending.activateModel || isActive || !activationEnabled} title={!managerEvidenceReady ? "Activation disabled: manager, installed runtime, or runtime SHA-256 evidence is unavailable" : !activationEligible ? "Activation disabled: model is marked incompatible" : !model.fileSha256 ? "Activation disabled: registered file identity is missing" : unverified ? "Explicitly run sidecar verification, then activate" : "Explicitly activate the verified model"} className="h-8 bg-cyan-400 px-2 text-[10px] text-slate-950 hover:bg-cyan-300">{pending.activateModel ? <Loader2 className="mr-1 size-3 animate-spin" /> : null}{activationLabel}</Button></div>
              </div>
              <div className="mt-3 rounded-lg border border-white/[0.06] bg-black/20 p-3"><div className="flex flex-wrap items-center justify-between gap-2"><p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-500">Latest benchmark</p><p className="text-[10px] text-slate-500">{run ? `${run.status} · ${run.verified ? "verified" : "not verified"} · ${formatDate(run.startedAt)}` : "No benchmark run"}</p></div>{run?.verified ? <><MetricsLine value={run.metrics} verified /><p className="mt-2 text-[10px] text-slate-500">Overall score: {run.overallScore === null || run.overallScore === undefined ? "Not measured" : formatNumber(run.overallScore)}</p></> : <p className="mt-2 text-[10px] text-slate-500">{run ? "Metrics not shown: this run is not verified." : "Not measured."}</p>}</div>
            </article>;
          })}
          {!models.length ? <p className="rounded-xl border border-dashed border-white/10 p-6 text-center text-xs text-slate-500">No registered models. Use Discover models to scan the configured managed directory.</p> : null}
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-cyan-300/10 bg-cyan-300/[0.025] p-3"><div><p className="text-xs font-semibold text-slate-200">Run benchmark</p><p className="mt-1 break-all text-[11px] text-slate-500">{selectedModel ? selectedModel.displayName : "Select a registered model"} · benchmark runner does not switch runtime models.</p></div><Button onClick={() => selectedModel && void onRunBenchmark?.(selectedModel.modelId)} disabled={!selectedModel || !onRunBenchmark || pending.runBenchmark} className="bg-cyan-400 text-slate-950 hover:bg-cyan-300">{pending.runBenchmark ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Activity className="mr-2 size-4" />}Run benchmark</Button></div>
        {errors.activateModel ? <ErrorNote message={errors.activateModel} /> : null}{errors.runBenchmark ? <ErrorNote message={errors.runBenchmark} /> : null}
        <details className="mt-4 rounded-lg border border-white/[0.06] p-3"><summary className="cursor-pointer text-xs text-slate-400">Recent runs ({benchmarkRuns.length})</summary><div className="mt-3 space-y-2">{benchmarkRuns.slice(0, 10).map(run => <div key={run.benchmarkId} className="rounded-lg bg-black/20 p-3"><p className="break-all text-[11px] text-slate-300">{run.benchmarkId} · {models.find(model => model.modelId === run.modelId)?.displayName ?? run.modelId}</p><p className="mt-1 text-[10px] text-slate-500">{run.status} · {run.verified ? "verified" : "not verified"} · {formatDate(run.startedAt)}</p>{run.verified ? <MetricsLine value={run.metrics} verified /> : <p className="mt-1 text-[10px] text-slate-500">Metrics not measured for display: run is unverified.</p>}</div>)}</div></details>
      </section>

      <section className="grid gap-5 xl:grid-cols-2">
        <section className="ryze-glass rounded-[1.5rem] p-5 sm:p-6" aria-labelledby="preferences-heading"><h2 id="preferences-heading" className="text-lg font-semibold text-white">Owner preferences</h2><p className="mt-1 text-xs leading-5 text-slate-500">Each update is explicit and saved through the owner preferences procedure.</p><div className="mt-4 grid gap-2 sm:grid-cols-2">{preferenceEntries(snapshot?.preferences).map(([key, value]) => <PreferenceEditor key={key} name={key} value={value} saving={Boolean(pending.updatePreference)} canUpdate={Boolean(onUpdatePreference)} onSave={next => void onUpdatePreference?.(key, next)} />)}</div>{errors.updatePreference ? <ErrorNote message={errors.updatePreference} /> : null}</section>
        <section className="ryze-glass rounded-[1.5rem] p-5 sm:p-6" aria-labelledby="hybrid-heading"><div className="flex items-center gap-2"><Activity className="size-4 text-cyan-300" /><h2 id="hybrid-heading" className="text-lg font-semibold text-white">One-time hybrid text test</h2></div><p className="mt-2 rounded-lg border border-amber-300/15 bg-amber-300/[0.035] p-3 text-xs leading-5 text-amber-100/90">Privacy note: this prompt may be sent to FreeLLMAPI online, or routed to local inference according to availability. It is submitted only when you click Run text test.</p><form onSubmit={submitHybridTest} className="mt-3"><label htmlFor="hybrid-prompt" className="mb-1 block text-xs text-slate-400">Prompt <span className="text-slate-600">(2–2,000 characters)</span></label><Textarea id="hybrid-prompt" value={prompt} onChange={event => setPrompt(event.target.value)} maxLength={2000} rows={4} placeholder="Enter a prompt for a one-time hybrid text test…" className="min-h-24 border-white/10 bg-[#080c15]/70 text-sm leading-6" /><div className="mt-1 flex justify-between text-[10px] text-slate-600"><span>Review before sending; this does not execute tools.</span><span>{prompt.length}/2,000</span></div><Button type="submit" disabled={prompt.trim().length < 2 || !onRunHybridTextTest || pending.runHybridTextTest} className="mt-3 bg-cyan-400 text-slate-950 hover:bg-cyan-300">{pending.runHybridTextTest ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Zap className="mr-2 size-4" />}Run text test</Button></form>{errors.runHybridTextTest ? <ErrorNote message={errors.runHybridTextTest} /> : null}{results?.hybridTextTest ? <HybridResult result={results.hybridTextTest} /> : null}</section>
      </section>
    </div>
  );
}

function preferenceEntries(preferences?: LocalAiPreferences | null): Array<[string, PreferenceValue]> {
  if (!preferences) return [];
  return [
    ["selectedModelId", preferences.selectedModelId], ["automaticSwitchingEnabled", preferences.automaticSwitchingEnabled],
    ["fastMinimumQualityScore", preferences.fastMinimumQualityScore], ["fastMinimumReliabilityScore", preferences.fastMinimumReliabilityScore],
    ["maxPeakRamMb", preferences.maxPeakRamMb], ["maxCpuUtilizationPercent", preferences.maxCpuUtilizationPercent],
    ...Object.entries(preferences.scoringWeights).map(([key, value]) => [`scoringWeights.${key}`, value] as [string, PreferenceValue]),
  ];
}

function StatusCard({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return <div className="min-w-0 rounded-xl border border-white/[0.07] bg-black/20 p-3"><p className="truncate text-[10px] font-bold uppercase tracking-[0.14em] text-slate-500">{label}</p><p className="mt-2 break-words text-sm font-semibold text-slate-100">{value}</p>{detail ? <p className="mt-1 break-words text-[10px] text-slate-500">{detail}</p> : null}</div>;
}
function statusClass(value: string) {
  const text = value.toLowerCase();
  if (["offline", "unavailable", "error", "failed", "incompatible", "unverified", "unknown", "unsupported", "degraded", "no evidence"].some(token => text.includes(token))) return "border-amber-300/25 bg-amber-300/10 text-amber-100";
  if (["online", "healthy", "available", "running", "compatible", "ready", "active", "connected"].some(token => text.includes(token))) return "border-emerald-300/25 bg-emerald-300/10 text-emerald-200";
  return "border-slate-300/15 bg-slate-300/10 text-slate-300";
}
function isActivationVerified(status: string) { return status.toLowerCase() === "compatible"; }
function formatNumber(value: number) { return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(3))); }
function formatBytes(bytes: number) { if (!Number.isFinite(bytes) || bytes < 0) return "Not reported"; return bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(2)} GiB` : `${(bytes / 1024 ** 2).toFixed(1)} MiB`; }
function formatDate(value: number | string) { const date = typeof value === "number" ? new Date(value) : new Date(value); return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString(); }
function readMetricObject(value: unknown): Record<string, unknown> | null { return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null; }
function MetricsLine({ value, verified }: { value: unknown; verified: boolean }) {
  const record = verified ? readMetricObject(value) : null;
  return <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-slate-400">{benchmarkMetricDefinitions.map(metric => {
    const measured = record?.[metric.key];
    const numeric = typeof measured === "number" && Number.isFinite(measured);
    return <span key={metric.key}>{metric.label}: <span className="tabular-nums text-slate-200">{numeric ? `${formatNumber(measured)}${metric.unit ?? ""}` : "Not measured"}</span></span>;
  })}</div>;
}
function ErrorNote({ message }: { message: string }) { return <p role="alert" className="mt-3 flex items-start gap-2 rounded-lg border border-rose-300/15 bg-rose-300/[0.04] p-3 text-xs leading-5 text-rose-100"><AlertTriangle className="mt-0.5 size-3.5 shrink-0" />{message}</p>; }
function HybridResult({ result }: { result: NonNullable<LocalAiControlCenterProps["results"]>["hybridTextTest"] }) {
  if (!result) return null;
  const output = result.output?.slice(0, outputLimit);
  return <section className="mt-4 rounded-xl border border-emerald-300/15 bg-emerald-300/[0.03] p-4" aria-live="polite" aria-label="Hybrid text test result"><div className="flex flex-wrap items-center gap-2"><CheckCircle2 className="size-4 text-emerald-300" /><h3 className="text-sm font-semibold text-emerald-100">One-time inference result</h3></div><div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-400"><span>Provider: <strong className="text-slate-200">{result.provider ?? "Not reported"}</strong></span><span>Model: <strong className="text-slate-200">{result.model ?? "Not reported"}</strong></span>{result.completedAt ? <span>Completed: {result.completedAt}</span> : null}</div>{result.error ? <ErrorNote message={result.error} /> : null}{output ? <div className="mt-3 max-h-64 overflow-auto rounded-lg border border-white/[0.06] bg-black/25 p-3"><pre className="whitespace-pre-wrap break-words text-xs leading-5 text-slate-200">{output}</pre>{result.output && result.output.length > outputLimit ? <p className="mt-2 text-[10px] text-slate-500">Output truncated to {outputLimit.toLocaleString()} characters.</p> : null}</div> : !result.error ? <p className="mt-3 text-xs text-slate-500">No output was supplied.</p> : null}</section>;
}
function PreferenceEditor({ name, value, saving, canUpdate, onSave }: { name: string; value: PreferenceValue; saving: boolean; canUpdate: boolean; onSave: (value: PreferenceValue) => void }) {
  const [draft, setDraft] = useState(String(value ?? ""));
  useEffect(() => setDraft(String(value ?? "")), [value]);
  const isWeight = name.startsWith("scoringWeights.");
  const field = isWeight ? name.slice("scoringWeights.".length) : name;
  const isText = name === "selectedModelId";
  const unchanged = draft === String(value ?? "");
  return <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.07] bg-black/20 p-3"><div className="min-w-0 flex-1"><p className="break-words text-xs font-medium text-slate-200">{name}</p>{typeof value === "boolean" ? <label className="mt-2 inline-flex items-center gap-2 text-xs text-slate-400"><input type="checkbox" checked={value} disabled={!canUpdate || saving} onChange={event => onSave(event.target.checked)} className="size-4 accent-cyan-300" /> Enabled</label> : <Input aria-label={`New value for ${name}`} type={isText ? "text" : "number"} step={isWeight || field.includes("Reliability") ? "0.01" : "any"} placeholder={value === null ? "Not set" : undefined} value={draft} onChange={event => setDraft(event.target.value)} className="mt-2 h-8 border-white/10 bg-[#080c15]/70 text-xs" />}</div>{typeof value === "boolean" ? null : <Button size="sm" variant="outline" disabled={!canUpdate || saving || unchanged} onClick={() => { if (draft === "") onSave(null); else if (isText) onSave(draft); else { const parsed = Number(draft); if (Number.isFinite(parsed)) onSave(parsed); } }} className="h-8 border-white/10 text-[10px]">{saving ? <Loader2 className="mr-1 size-3 animate-spin" /> : null}Update</Button>}</div>;
}
