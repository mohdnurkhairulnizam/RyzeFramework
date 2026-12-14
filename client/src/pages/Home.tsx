import { useAuth } from "@/_core/hooks/useAuth";
import DashboardLayout from "@/components/DashboardLayout";
import MemoryGovernancePanel from "@/components/MemoryGovernancePanel";
import SkillCatalogPanel from "@/components/SkillCatalogPanel";
import SelfCapabilityPanel from "@/components/SelfCapabilityPanel";
import CatalogAdapterReviewPanel from "@/components/CatalogAdapterReviewPanel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { FILE_RETENTION_MS } from "@shared/fileRetention";
import {
  Activity,
  Archive,
  Bot,
  BrainCircuit,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  CloudUpload,
  ClipboardCheck,
  Copy,
  Download,
  ExternalLink,
  FileText,
  FolderOpen,
  Gauge,
  History,
  KeyRound,
  Loader2,
  LockKeyhole,
  MessageSquareText,
  Network,
  Paperclip,
  Plus,
  RefreshCcw,
  Settings2,
  ShieldCheck,
  Sparkles,
  TerminalSquare,
  Trash2,
  UserRound,
  Eye,
  XCircle,
} from "lucide-react";
import {
  ChangeEvent,
  FormEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";

type View = "workspace" | "capability" | "memory" | "files" | "catalog" | "settings";

const viewItems: { id: View; label: string; icon: typeof Activity }[] = [
  { id: "workspace", label: "Workspace", icon: Activity },
  { id: "capability", label: "My capability", icon: Gauge },
  { id: "memory", label: "Memory vault", icon: BrainCircuit },
  { id: "files", label: "File manifest", icon: FolderOpen },
  { id: "catalog", label: "Skills & catalogs", icon: Sparkles },
  { id: "settings", label: "Settings", icon: Settings2 },
];

function formatDate(value: Date | string | null | undefined) {
  if (!value) return "—";
  return new Date(value).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function statusTone(status: string) {
  if (status === "COMPLETED")
    return "border-emerald-400/25 bg-emerald-400/10 text-emerald-300";
  if (status === "FAILED")
    return "border-rose-400/25 bg-rose-400/10 text-rose-300";
  return "border-cyan-400/25 bg-cyan-400/10 text-cyan-200";
}

function taskIcon(status: string) {
  if (status === "COMPLETED")
    return <CheckCircle2 className="size-4 text-emerald-300" />;
  if (status === "FAILED") return <XCircle className="size-4 text-rose-300" />;
  return <Loader2 className="size-4 animate-spin text-cyan-300" />;
}

function LocalLogin() {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/local-auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ password }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Sign-in failed.");
      window.location.reload();
    } catch (loginError) {
      setError(
        loginError instanceof Error ? loginError.message : "Sign-in failed."
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#070b14] px-5 text-white">
      <form
        onSubmit={submit}
        className="w-full max-w-md rounded-3xl border border-white/10 bg-white/[0.04] p-8 shadow-2xl"
      >
        <div className="mb-6 flex size-12 items-center justify-center rounded-2xl bg-cyan-300/10">
          <LockKeyhole className="size-6 text-cyan-200" />
        </div>
        <p className="text-xs font-semibold uppercase tracking-[0.22em] text-cyan-200">
          Ryze · local computer
        </p>
        <h1 className="mt-3 text-3xl font-semibold">Unlock your workspace</h1>
        <p className="mt-3 text-sm leading-6 text-slate-400">
          Enter the owner password you set during installation. This local app
          is available only on this computer.
        </p>
        <label
          htmlFor="local-owner-password"
          className="mt-7 block text-sm font-medium text-slate-200"
        >
          Owner password
        </label>
        <Input
          id="local-owner-password"
          autoComplete="current-password"
          type="password"
          value={password}
          onChange={event => setPassword(event.target.value)}
          className="mt-2 h-12 border-white/10 bg-slate-950/70"
          required
          minLength={6}
          maxLength={1024}
        />
        {error ? (
          <p role="alert" className="mt-3 text-sm text-rose-300">
            {error}
          </p>
        ) : null}
        <Button
          type="submit"
          disabled={busy || password.length < 6}
          className="mt-5 h-12 w-full bg-cyan-500 text-slate-950 hover:bg-cyan-400"
        >
          {busy ? "Checking…" : "Unlock locally"}
        </Button>
        <p className="mt-5 text-xs leading-5 text-slate-500">
          Six characters are accepted, but a six-digit PIN is easier to guess.
          Prefer a longer passphrase. Use the app through its localhost address;
          do not expose this port to your network.
        </p>
      </form>
    </main>
  );
}

export default function Home() {
  const { isAuthenticated, loading: authLoading } = useAuth();
  const utils = trpc.useUtils();
  const { data, isLoading, error } = trpc.ryze.dashboard.useQuery(undefined, {
    enabled: isAuthenticated,
    refetchInterval: 2200,
  });
  const exportQuery = trpc.ryze.exportData.useQuery(undefined, {
    enabled: false,
  });
  const [activeView, setActiveView] = useState<View>("workspace");
  const [activeSessionId, setActiveSessionId] = useState<string | undefined>();
  const [telegramCode, setTelegramCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [prompt, setPrompt] = useState("");
  const [settings, setSettings] = useState({
    provider: "local-demo" as
      | "local-demo"
      | "ollama-ready"
      | "external-disabled",
    ryzeModel: "ryze-safe-demo",
    nerdModel: "nerd-safe-demo",
    demoMode: true,
    selfModificationApprovalCode: "",
  });
  const uploadInput = useRef<HTMLInputElement>(null);
  const localBuild = import.meta.env.VITE_LOCAL_MODE === "true";
  const integrationStatus = trpc.ryze.integrationStatus.useQuery(undefined, {
    enabled: localBuild && isAuthenticated,
    refetchInterval: 10000,
  });
  const selfCapabilityInspection = trpc.ryze.selfCapabilityInspection.useQuery(undefined, {
    enabled: isAuthenticated,
    refetchInterval: 15000,
  });
  const pendingApprovals = trpc.ryze.pendingApprovalRequests.useQuery(undefined, {
    enabled: localBuild && isAuthenticated,
    refetchInterval: 1500,
  });
  const resolveApproval = trpc.ryze.resolveApprovalRequest.useMutation({
    onSuccess: async result => {
      await pendingApprovals.refetch();
      toast.success(result.status === "approved" ? "Approval granted. Ryze may resume the exact requested step." : "Approval denied. Ryze will not run that step.");
    },
    onError: error => toast.error(error.message),
  });
  const catalogAdapterReference = trpc.ryze.catalogAdapterReference.useQuery(undefined, { enabled: localBuild && isAuthenticated });
  const catalogAdapterProposals = trpc.ryze.catalogAdapterProposals.useQuery(undefined, { enabled: localBuild && isAuthenticated, refetchInterval: 10000 });
  const browserBridgeStatus = trpc.ryze.browserBridgeStatus.useQuery(undefined, { enabled: localBuild && isAuthenticated, refetchInterval: 5000 });
  const watchdogIncidents = trpc.ryze.watchdogIncidents.useQuery(undefined, { enabled: localBuild && isAuthenticated, refetchInterval: 10000 });
  const watchdogActivity = trpc.ryze.watchdogActivity.useQuery(undefined, { enabled: localBuild && isAuthenticated, refetchInterval: 5000 });
  const prepareBrowserBridge = trpc.ryze.prepareBrowserBridge.useMutation({ onSuccess: async () => { await browserBridgeStatus.refetch(); toast.success("Browser Bridge is prepared. You can start it from this dashboard."); }, onError: error => toast.error(error.message) });
  const startBrowserBridge = trpc.ryze.startBrowserBridge.useMutation({
    onSuccess: async result => {
      await browserBridgeStatus.refetch();
      if (result?.running) toast.success(result.started ? "Browser Bridge is running on the fixed loopback endpoint." : "Browser Bridge is already running; Ryze confirmed its health endpoint.");
      else toast.error("Browser Bridge did not report healthy within 30 seconds. Check that Python 3.12 and Playwright Chromium are installed, then start it again.");
    },
    onError: error => toast.error(error.message),
  });
  const stopBrowserBridge = trpc.ryze.stopBrowserBridge.useMutation({
    onSuccess: async result => {
      await browserBridgeStatus.refetch();
      if (result?.running) toast.error("Browser Bridge is still answering on 127.0.0.1:8000. Stop that process manually before retesting.");
      else toast.success("Browser Bridge stopped.");
    },
    onError: error => toast.error(error.message),
  });
  const addBrowserBridgeAdapter = trpc.ryze.addBrowserBridgeAdapter.useMutation({ onSuccess: async () => { await catalogAdapterProposals.refetch(); toast.success("Browser Bridge adapter proposal added. Validate and approve it before activation."); }, onError: error => toast.error(error.message) });
  const validateCatalogAdapterProposal = trpc.ryze.validateCatalogAdapterProposal.useMutation({ onSuccess: async result => { await catalogAdapterProposals.refetch(); toast.success(result?.status === "validated" ? "Static validation passed. Owner approval is now available." : "Static validation blocked this adapter proposal."); }, onError: error => toast.error(error.message) });
  const approveCatalogAdapterProposal = trpc.ryze.approveCatalogAdapterProposal.useMutation({ onSuccess: async () => { await catalogAdapterProposals.refetch(); toast.success("Adapter proposal approved. Activation remains a separate rollback-gated step."); }, onError: error => toast.error(error.message) });
  const activateBrowserBridgeCatalogAdapterProposal = trpc.ryze.activateBrowserBridgeCatalogAdapterProposal.useMutation({ onSuccess: async () => { await catalogAdapterProposals.refetch(); toast.success("Browser Bridge activated and registered as a callable bounded tool."); }, onError: error => toast.error(error.message) });
  const retryBlockedCatalogAdapterProposal = trpc.ryze.retryBlockedCatalogAdapterProposal.useMutation({ onSuccess: async () => { await catalogAdapterProposals.refetch(); toast.success("A fresh proposal was created. The blocked proposal remains in audit history."); }, onError: error => toast.error(error.message) });
  const blockCatalogAdapterProposal = trpc.ryze.blockCatalogAdapterProposal.useMutation({ onSuccess: async () => { await catalogAdapterProposals.refetch(); toast.success("Adapter proposal blocked and retained in the registry audit history."); }, onError: error => toast.error(error.message) });
  const removeCatalogAdapterProposal = trpc.ryze.removeCatalogAdapterProposal.useMutation({ onSuccess: async () => { await catalogAdapterProposals.refetch(); toast.success("Adapter proposal archived from the registry view; its audit history was retained."); }, onError: error => toast.error(error.message) });
  const restoreCatalogAdapterProposal = trpc.ryze.restoreCatalogAdapterProposal.useMutation({ onSuccess: async () => { await catalogAdapterProposals.refetch(); toast.success("Archived proposal restored to the registry as blocked."); }, onError: error => toast.error(error.message) });
  const editCatalogAdapterProposal = trpc.ryze.editCatalogAdapterProposal.useMutation({ onSuccess: async () => { await catalogAdapterProposals.refetch(); toast.success("Adapter proposal versioned. The previous version was blocked."); }, onError: error => toast.error(error.message) });
  const configureFreeLlmApi = trpc.ryze.configureFreeLlmApi.useMutation({
    onSuccess: async result => {
      await integrationStatus.refetch();
      toast.success(result.message);
    },
    onError: mutationError => toast.error(mutationError.message),
  });
  const freeLlmApiProfiles = trpc.ryze.freeLlmApiProfiles.useQuery(undefined, { enabled: localBuild && isAuthenticated });
  const saveFreeLlmApiProfile = trpc.ryze.saveFreeLlmApiProfile.useMutation({ onSuccess: async () => { await freeLlmApiProfiles.refetch(); toast.success("FreeLLMAPI profile saved. Restart Ryze before sending a prompt."); }, onError: error => toast.error(error.message) });
  const selectFreeLlmApiProfile = trpc.ryze.selectFreeLlmApiProfile.useMutation({ onSuccess: async result => { await Promise.all([freeLlmApiProfiles.refetch(), integrationStatus.refetch()]); toast.success(result.message); }, onError: error => toast.error(error.message) });
  const deleteFreeLlmApiProfile = trpc.ryze.deleteFreeLlmApiProfile.useMutation({ onSuccess: async () => { await freeLlmApiProfiles.refetch(); toast.success("FreeLLMAPI profile removed."); }, onError: error => toast.error(error.message) });
  const exportFreeLlmApiProfiles = trpc.ryze.exportFreeLlmApiProfiles.useMutation({ onError: error => toast.error(error.message) });
  const importFreeLlmApiProfiles = trpc.ryze.importFreeLlmApiProfiles.useMutation({ onSuccess: async result => { await freeLlmApiProfiles.refetch(); toast.success(`Imported ${result.imported} profile${result.imported === 1 ? "" : "s"}.`); }, onError: error => toast.error(error.message) });
  const telegramControl = trpc.ryze.telegramControl.useQuery(undefined, {
    enabled: localBuild && isAuthenticated,
    refetchInterval: 5000,
  });
  const telegramBridge = trpc.ryze.telegramBridgeStatus.useQuery(undefined, {
    enabled: localBuild && isAuthenticated,
    refetchInterval: 1500,
  });
  const configureTelegramBridge = trpc.ryze.configureTelegramBridge.useMutation({
    onSuccess: result => { void telegramBridge.refetch(); toast.success(result.message); },
    onError: error => toast.error(error.message),
  });
  const startTelegramLogin = trpc.ryze.startTelegramLogin.useMutation({
    onSuccess: result => { void telegramBridge.refetch(); toast.success(result.message); },
    onError: error => toast.error(error.message),
  });
  const submitTelegramLoginCode = trpc.ryze.submitTelegramLoginCode.useMutation({
    onSuccess: result => { void telegramBridge.refetch(); toast.success(result.message); },
    onError: error => toast.error(error.message),
  });
  const submitTelegramTwoStepPassword = trpc.ryze.submitTelegramTwoStepPassword.useMutation({
    onSuccess: result => { void telegramBridge.refetch(); toast.success(result.message); },
    onError: error => toast.error(error.message),
  });
  const startTelegramWorker = trpc.ryze.startTelegramWorker.useMutation({
    onSuccess: result => { void telegramBridge.refetch(); toast.success(result.message); },
    onError: error => toast.error(error.message),
  });
  const stopTelegramWorker = trpc.ryze.stopTelegramWorker.useMutation({
    onSuccess: result => { void telegramBridge.refetch(); toast.success(result.message); },
    onError: error => toast.error(error.message),
  });
  const pauseTelegramWorker = trpc.ryze.pauseTelegramWorker.useMutation({
    onSuccess: () => { void telegramBridge.refetch(); toast.success("Telegram worker pause requested."); },
    onError: error => toast.error(error.message),
  });
  const resumeTelegramWorker = trpc.ryze.resumeTelegramWorker.useMutation({
    onSuccess: () => { void telegramBridge.refetch(); toast.success("Telegram worker resume requested."); },
    onError: error => toast.error(error.message),
  });
  const saveTelegramAccount = trpc.ryze.saveTelegramAccount.useMutation({
    onSuccess: () => void telegramControl.refetch(),
    onError: error => toast.error(error.message),
  });
  const removeTelegramAccount = trpc.ryze.removeTelegramAccount.useMutation({
    onSuccess: () => { void telegramControl.refetch(); toast.success("Telegram account removed from Ryze control."); },
    onError: error => toast.error(error.message),
  });
  const setTelegramAdmin = trpc.ryze.setTelegramAdminIdentity.useMutation({
    onSuccess: () => { void telegramControl.refetch(); toast.success("Telegram admin identity updated."); },
    onError: error => toast.error(error.message),
  });
  const saveTelegramSubadmin = trpc.ryze.saveTelegramSubadmin.useMutation({
    onSuccess: async () => { await telegramControl.refetch(); toast.success("Sub-admin saved. A new session will be used after any role or name change."); },
    onError: error => toast.error(error.message),
  });
  const removeTelegramSubadmin = trpc.ryze.removeTelegramSubadmin.useMutation({
    onSuccess: async () => { await telegramControl.refetch(); toast.success("Sub-admin removed. Access is revoked immediately; the audit history is retained."); },
    onError: error => toast.error(error.message),
  });
  const setTelegramPermanentCode = trpc.ryze.setTelegramPermanentCode.useMutation({
    onSuccess: () => { void telegramControl.refetch(); toast.success("Permanent Telegram recovery code saved as a hash."); },
    onError: error => toast.error(error.message),
  });
  const issueTelegramCode = trpc.ryze.issueTelegramSecretCode.useMutation({
    onSuccess: result => { void telegramControl.refetch(); setTelegramCode({ code: result.code, expiresAt: String(result.expiresAt) }); toast.success("One-time code generated locally."); },
    onError: error => toast.error(error.message),
  });

  useEffect(() => {
    if (!activeSessionId && data?.sessions[0])
      setActiveSessionId(data.sessions[0].id);
  }, [activeSessionId, data?.sessions]);

  useEffect(() => {
    if (data?.settings) {
      setSettings(current => ({
        provider: data.settings.provider as
          | "local-demo"
          | "ollama-ready"
          | "external-disabled",
        ryzeModel: data.settings.ryzeModel,
        nerdModel: data.settings.nerdModel,
        demoMode: data.settings.demoMode,
        selfModificationApprovalCode: current.selfModificationApprovalCode,
      }));
    }
  }, [data?.settings]);

  const refresh = () => utils.ryze.dashboard.invalidate();
  const submitTask = trpc.ryze.submitTask.useMutation({
    onSuccess: async result => {
      setPrompt("");
      await refresh();
      if (!result.success)
        toast.error(
          "The task failed or was blocked. Review its status and logs."
        );
      else
        toast.success(
          result.mode === "opencode"
            ? "OpenCode replied through FreeLLMAPI."
            : "Ryze completed the safe local demo workflow."
        );
    },
    onError: mutationError => toast.error(mutationError.message),
  });
  const createSession = trpc.ryze.createSession.useMutation({
    onSuccess: async session => {
      setActiveSessionId(session.id);
      await refresh();
      toast.success("New sandbox session created.");
    },
    onError: mutationError => toast.error(`New chat could not be created: ${mutationError.message}`),
  });
  const deleteSession = trpc.ryze.deleteSession.useMutation({
    onSuccess: async result => {
      if (activeSessionId === result.sessionId) setActiveSessionId(undefined);
      await refresh();
      toast.success("Session deleted.");
    },
    onError: mutationError => toast.error(mutationError.message),
  });
  const summarizeSession = trpc.ryze.summarizeSession.useMutation({
    onSuccess: async result => {
      await refresh();
      toast.success(`Session summary saved to Experience Memory (${result.memoryId}).`);
    },
    onError: mutationError => toast.error(mutationError.message),
  });
  const upload = trpc.ryze.upload.useMutation({
    onSuccess: async file => {
      await refresh();
      toast.success(
        `${file.originalName} added to the portable file manifest.`
      );
    },
    onError: mutationError => toast.error(mutationError.message),
  });
  const deleteFile = trpc.ryze.deleteFile.useMutation({
    onSuccess: async () => {
      await refresh();
      toast.success("File removed from active local storage.");
    },
    onError: mutationError => toast.error(mutationError.message),
  });
  const operationalBaseline = trpc.ryze.operationalBaseline.useMutation({
    onSuccess: result => {
      setBaselineConsole(result.consoleText);
      void refresh();
      toast.success(
        result.ok
          ? "Operational baseline check completed."
          : "Baseline check finished with an issue. Review the console."
      );
    },
    onError: mutationError => {
      setBaselineConsole(
        `RYZE OPERATIONAL BASELINE FAILED\n\n${mutationError.message}`
      );
      toast.error(mutationError.message);
    },
  });
  const stage1SelfTest = trpc.ryze.stage1SelfTest.useMutation({
    onSuccess: result => {
      setStage1Console(result.consoleText);
      toast.success("Stage 1 self-test completed. Review PASS, WARN, and NOT_RUN results.");
    },
    onError: mutationError => {
      setStage1Console(`RYZE STAGE 1 SELF-TEST FAILED\n\n${mutationError.message}`);
      toast.error(mutationError.message);
    },
  });
  const stage2SelfTest = trpc.ryze.stage2SelfTest.useMutation({
    onSuccess: result => {
      setStage2Console(result.consoleText);
      toast.success(
        result.ok
          ? "Stage 2 preflight completed. Windows acceptance remains a separate step."
          : "Stage 2 preflight found an issue. Review the report."
      );
    },
    onError: mutationError => {
      setStage2Console(`RYZE STAGE 2 PREFLIGHT FAILED\n\n${mutationError.message}`);
      toast.error(mutationError.message);
    },
  });
  const providerFaultSelfTest = trpc.ryze.providerFaultSelfTest.useMutation({
    onSuccess: result => { setProviderFaultConsole(result.consoleText); toast.success("Provider fault self-test completed. Review the report."); },
    onError: mutationError => { setProviderFaultConsole(`RYZE PROVIDER FAULT SELF-TEST FAILED\n\n${mutationError.message}`); toast.error(mutationError.message); },
  });
  const privateBackup = trpc.ryze.privateBackup.useMutation({
    onSuccess: async result => { await utils.ryze.privateBackups.invalidate(); toast.success(`Private backup created: ${result.backupDirectory}`); },
    onError: mutationError => toast.error(mutationError.message),
  });
  const privateBackups = trpc.ryze.privateBackups.useQuery(undefined, { enabled: localBuild && isAuthenticated, refetchInterval: 10000 });
  const [selectedPrivateBackup, setSelectedPrivateBackup] = useState("");
  const privateRestore = trpc.ryze.requestPrivateRestore.useMutation({
    onSuccess: result => toast.success(`${result.name} is queued. Stop and restart Ryze to apply it.`),
    onError: mutationError => toast.error(mutationError.message),
  });
  useEffect(() => {
    if (!selectedPrivateBackup && privateBackups.data?.[0]) setSelectedPrivateBackup(privateBackups.data[0].backupPath);
  }, [privateBackups.data, selectedPrivateBackup]);
  const [baselineConsole, setBaselineConsole] = useState("");
  const [stage1Console, setStage1Console] = useState("");
  const [stage2Console, setStage2Console] = useState("");
  const [providerFaultConsole, setProviderFaultConsole] = useState("");
  const updateSettings = trpc.ryze.updateSettings.useMutation({
    onSuccess: async () => {
      await refresh();
      setSettings(current => ({ ...current, selfModificationApprovalCode: "" }));
      toast.success(
        "Safe sandbox settings saved. External actions remain disabled."
      );
    },
  });

  const activeTasks = useMemo(
    () =>
      (data?.tasks ?? []).filter(
        task => task.status === "PENDING" || task.status === "IN_PROGRESS"
      ),
    [data?.tasks]
  );
  const completedTasks = useMemo(
    () => (data?.tasks ?? []).filter(task => task.status === "COMPLETED"),
    [data?.tasks]
  );
  const failedTasks = useMemo(
    () => (data?.tasks ?? []).filter(task => task.status === "FAILED"),
    [data?.tasks]
  );
  const scopedTasks = useMemo(
    () =>
      (data?.tasks ?? []).filter(
        task => !activeSessionId || task.sessionId === activeSessionId
      ),
    [data?.tasks, activeSessionId]
  );

  const logsFor = (taskId: string) =>
    (data?.logs ?? [])
      .filter(log => log.taskId === taskId)
      .sort((a, b) => a.sequence - b.sequence);

  async function onSubmitTask() {
    if (prompt.trim().length < 2)
      return toast.error("Describe a safe sandbox action first.");
    await submitTask.mutateAsync({
      sessionId: activeSessionId,
      prompt: prompt.trim(),
    });
  }

  async function onFileSelected(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > 5 * 1024 * 1024)
      return toast.error("The safe sandbox accepts files up to 5 MB.");
    const allowed = [
      "text/plain",
      "text/markdown",
      "text/csv",
      "application/json",
      "application/pdf",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "image/png",
      "image/jpeg",
    ];
    if (!allowed.includes(file.type))
      return toast.error(
        "Use a TXT, MD, CSV, JSON, PDF, DOCX, PNG, or JPEG file."
      );
    const encoded = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
      reader.onerror = () => reject(new Error("The file could not be read."));
      reader.readAsDataURL(file);
    });
    await upload.mutateAsync({
      fileName: file.name,
      mimeType: file.type,
      base64: encoded,
      byteSize: file.size,
    });
  }

  async function downloadExport() {
    const response = await exportQuery.refetch();
    if (!response.data) return toast.error("The export is not available yet.");
    const blob = new Blob([JSON.stringify(response.data, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `project-ryze-sandbox-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
    toast.success("Portable sandbox export downloaded.");
  }

  const sidebar = (
    <div className="flex h-full flex-col">
      <div className="mb-5 grid grid-cols-3 gap-2">
        <Metric label="Active" value={activeTasks.length} tone="cyan" />
        <Metric label="Done" value={completedTasks.length} tone="emerald" />
        <Metric label="Failed" value={failedTasks.length} tone="rose" />
      </div>
      <div className="mb-4 flex items-center justify-between px-2">
        <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-500">
          Control deck
        </p>
        <div className="size-2 rounded-full bg-emerald-300 shadow-[0_0_12px_rgba(110,231,183,0.9)]" />
      </div>
      <nav className="space-y-1">
        {viewItems.map(item => {
          const Icon = item.icon;
          const selected = activeView === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setActiveView(item.id)}
              className={cn(
                "flex h-10 w-full items-center gap-3 rounded-xl px-3 text-left text-sm transition-all",
                selected
                  ? "bg-gradient-to-r from-cyan-400/15 to-blue-500/10 text-cyan-100 shadow-[inset_0_0_0_1px_rgba(103,232,249,0.12)]"
                  : "text-slate-400 hover:bg-white/[0.05] hover:text-slate-100"
              )}
            >
              <Icon
                className={cn(
                  "size-4",
                  selected ? "text-cyan-300" : "text-slate-500"
                )}
              />
              {item.label}
            </button>
          );
        })}
      </nav>
      <div className="mt-7 flex items-center justify-between px-2">
        <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-500">
          Sessions
        </p>
        <button
          onClick={() => createSession.mutate({})}
          disabled={createSession.isPending}
          className="text-cyan-300 transition hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
          aria-label="Create sandbox session"
        >
          <Plus className="size-4" />
        </button>
      </div>
      <div className="mt-2 space-y-1">
        {(data?.sessions ?? []).map(session => (
          <button
            key={session.id}
            onClick={() => {
              setActiveSessionId(session.id);
              setActiveView("workspace");
            }}
            className={cn(
              "group flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left transition",
              activeSessionId === session.id
                ? "bg-white/[0.07] text-white"
                : "text-slate-400 hover:bg-white/[0.04]"
            )}
          >
            <MessageSquareText
              className={cn(
                "size-4 shrink-0",
                activeSessionId === session.id
                  ? "text-violet-300"
                  : "text-slate-600"
              )}
            />
            <span className="truncate text-sm">{session.name}</span>
            <ChevronRight className="ml-auto size-3.5 opacity-0 transition group-hover:opacity-70" />
          </button>
        ))}
        {!isLoading && !data?.sessions.length ? (
          <p className="rounded-xl border border-dashed border-white/10 px-3 py-3 text-xs leading-5 text-slate-500">
            Your first task creates an isolated testing session.
          </p>
        ) : null}
      </div>
      <div className="mt-auto rounded-2xl border border-cyan-300/10 bg-cyan-300/[0.04] p-3.5">
        <div className="flex items-center gap-2 text-xs font-semibold text-cyan-100">
          <ShieldCheck className="size-4 text-cyan-300" /> Safe mode enforced
        </div>
        <p className="mt-2 text-xs leading-5 text-slate-500">
          {localBuild
            ? "OpenCode exposes nine bounded owner-scoped Ryze tools, including self-capability inspection, catalog discovery, an approved weather adapter, governed adapter proposals, and an owner-approved controlled-script simulation. Shell, credentials, and external delivery remain denied."
            : "Shell, external LLM, email, and Telegram actions are disabled in this hosted test environment."}
        </p>
      </div>
    </div>
  );

  if (localBuild && !isAuthenticated)
    return authLoading ? (
      <main className="flex min-h-screen items-center justify-center bg-[#070b14]">
        <Loader2 className="size-7 animate-spin text-cyan-300" />
      </main>
    ) : (
      <LocalLogin />
    );
  if (isLoading && isAuthenticated)
    return (
      <DashboardLayout sidebar={sidebar}>
        <div className="flex min-h-[70vh] items-center justify-center">
          <Loader2 className="size-7 animate-spin text-cyan-300" />
        </div>
      </DashboardLayout>
    );
  if (error && isAuthenticated)
    return (
      <DashboardLayout sidebar={sidebar}>
        <div className="ryze-glass mx-auto mt-16 max-w-2xl rounded-3xl p-8">
          <CircleAlert className="mb-4 size-7 text-rose-300" />
          <h1 className="text-2xl font-semibold text-white">
            Sandbox connection needs attention
          </h1>
          <p className="mt-3 text-slate-400">{error.message}</p>
          <Button onClick={() => refresh()} className="mt-6">
            Retry connection
          </Button>
        </div>
      </DashboardLayout>
    );

  return (
    <DashboardLayout sidebar={sidebar} contentClassName={activeView === "workspace" ? "workspace-shell h-[calc(100dvh-3.5rem)] min-h-0 overflow-hidden p-0 md:h-dvh" : undefined}>
      <div className={activeView === "workspace" ? "flex h-full min-h-0 flex-col gap-3 p-3 sm:gap-4 sm:p-4 lg:p-6" : ""}>
      <div className="ryze-ambient pointer-events-none fixed inset-0 -z-10" />
      {localBuild && activeView !== "workspace" ? (
        <IntegrationStatusBanner status={integrationStatus.data} />
      ) : null}
      {activeView === "workspace" && (
        <Workspace
          prompt={prompt}
          setPrompt={setPrompt}
          submitTask={onSubmitTask}
          submitting={submitTask.isPending}
          scopedTasks={scopedTasks}
          logsFor={logsFor}
          activeSession={data?.sessions.find(
            session => session.id === activeSessionId
          )}
          onNewSession={() => createSession.mutate({})}
          creatingSession={createSession.isPending}
          onDeleteSession={() => {
            if (!activeSessionId) return;
            if (window.confirm("Delete this session and its task history? This cannot be undone.")) deleteSession.mutate({ sessionId: activeSessionId });
          }}
          onSummarizeSession={() => {
            if (activeSessionId) summarizeSession.mutate({ sessionId: activeSessionId });
          }}
          uploadInput={uploadInput}
          onSelectFile={onFileSelected}
          uploading={upload.isPending}
          files={data?.files ?? []}
          chatReady={Boolean(integrationStatus.data?.chatReady)}
          pendingApprovals={pendingApprovals.data ?? []}
          resolvingApproval={resolveApproval.isPending}
          onResolveApproval={(id, decision) => resolveApproval.mutate({ id, decision })}
        />
      )}
      {activeView === "capability" && (
        <SelfCapabilityPanel
          report={selfCapabilityInspection.data}
          loading={selfCapabilityInspection.isLoading}
          error={selfCapabilityInspection.error?.message}
          onRefresh={() => void selfCapabilityInspection.refetch()}
          refreshing={selfCapabilityInspection.isFetching}
        />
      )}
      {activeView === "memory" && (
        <MemoryGovernancePanel legacyMemory={data?.memory ?? []} skills={data?.skills ?? []} />
      )}
      {activeView === "files" && (
        <FilesView
          files={data?.files ?? []}
          uploadInput={uploadInput}
          onSelectFile={onFileSelected}
          uploading={upload.isPending}
          onDeleteFile={fileId => deleteFile.mutate({ fileId })}
          deletingFile={deleteFile.isPending}
        />
      )}
      {activeView === "catalog" && <SkillCatalogPanel />}
      {activeView === "settings" && (
            <SettingsView
          settings={settings}
          setSettings={setSettings}
          save={() => updateSettings.mutate({ ...settings, selfModificationApprovalCode: settings.selfModificationApprovalCode.trim() || undefined })}
          saving={updateSettings.isPending}
          exportData={downloadExport}
          exporting={exportQuery.isFetching}
          localBuild={localBuild}
              integrationStatus={integrationStatus.data}
              configureFreeLlmApi={input => configureFreeLlmApi.mutate(input)}
              configuringFreeLlmApi={configureFreeLlmApi.isPending}
              profiles={freeLlmApiProfiles.data ?? []}
              saveProfile={input => saveFreeLlmApiProfile.mutate(input)}
              savingProfile={saveFreeLlmApiProfile.isPending}
              selectProfile={id => selectFreeLlmApiProfile.mutate({ id })}
              deleteProfile={id => deleteFreeLlmApiProfile.mutate({ id })}
              exportProfiles={async passphrase => {
                const serialized = await exportFreeLlmApiProfiles.mutateAsync({ passphrase });
                const url = URL.createObjectURL(new Blob([serialized], { type: "application/json" }));
                const anchor = document.createElement("a"); anchor.href = url; anchor.download = "ryze-freellmapi-profiles.json"; anchor.click(); URL.revokeObjectURL(url);
              }}
              importProfiles={input => importFreeLlmApiProfiles.mutate(input)}
              adapterReference={catalogAdapterReference.data}
              adapterProposals={catalogAdapterProposals.data ?? []}
              browserBridgeStatus={browserBridgeStatus.data}
              prepareBrowserBridge={() => prepareBrowserBridge.mutate()}
              preparingBrowserBridge={prepareBrowserBridge.isPending}
              startBrowserBridge={() => startBrowserBridge.mutate()}
              startingBrowserBridge={startBrowserBridge.isPending}
              stopBrowserBridge={() => stopBrowserBridge.mutate()}
              stoppingBrowserBridge={stopBrowserBridge.isPending}
              addBrowserBridgeAdapter={() => addBrowserBridgeAdapter.mutate()}
              addingBrowserBridgeAdapter={addBrowserBridgeAdapter.isPending}
              validateCatalogAdapterProposal={id => validateCatalogAdapterProposal.mutate({ id })}
              validatingCatalogAdapterProposal={validateCatalogAdapterProposal.isPending}
              approveCatalogAdapterProposal={proposal => approveCatalogAdapterProposal.mutate({ proposalId: proposal.id, expectedProposalHash: proposal.proposalHash, ownerConfirmed: true, requestedFrom: "dashboard" })}
              approvingCatalogAdapterProposal={approveCatalogAdapterProposal.isPending}
              activateBrowserBridgeCatalogAdapterProposal={proposal => activateBrowserBridgeCatalogAdapterProposal.mutate({ proposalId: proposal.id, expectedProposalHash: proposal.proposalHash, ownerConfirmed: true, requestedFrom: "dashboard" })}
              activatingBrowserBridgeCatalogAdapterProposal={activateBrowserBridgeCatalogAdapterProposal.isPending}
              retryBlockedCatalogAdapterProposal={id => retryBlockedCatalogAdapterProposal.mutate({ id })}
              retryingBlockedCatalogAdapterProposal={retryBlockedCatalogAdapterProposal.isPending}
              blockCatalogAdapterProposal={id => blockCatalogAdapterProposal.mutate({ id })}
              blockingCatalogAdapterProposal={blockCatalogAdapterProposal.isPending}
              removeCatalogAdapterProposal={id => removeCatalogAdapterProposal.mutate({ id })}
              removingCatalogAdapterProposal={removeCatalogAdapterProposal.isPending}
              restoreCatalogAdapterProposal={id => restoreCatalogAdapterProposal.mutate({ id })}
              restoringCatalogAdapterProposal={restoreCatalogAdapterProposal.isPending}
              editCatalogAdapterProposal={input => editCatalogAdapterProposal.mutate(input)}
              editingCatalogAdapterProposal={editCatalogAdapterProposal.isPending}
          telegramControl={telegramControl.data}
          telegramBridge={telegramBridge.data}
          saveTelegramAccount={input => saveTelegramAccount.mutate(input)}
          removeTelegramAccount={() => removeTelegramAccount.mutate()}
          setTelegramAdmin={identity => setTelegramAdmin.mutate({ identity })}
          saveTelegramSubadmin={input => saveTelegramSubadmin.mutate(input)}
          removeTelegramSubadmin={input => removeTelegramSubadmin.mutate(input)}
          setTelegramPermanentCode={code => setTelegramPermanentCode.mutate({ code })}
          issueTelegramCode={() => issueTelegramCode.mutate()}
          telegramCode={telegramCode}
          configureTelegramBridge={input => configureTelegramBridge.mutate(input)}
          startTelegramLogin={() => startTelegramLogin.mutate()}
          submitTelegramLoginCode={value => submitTelegramLoginCode.mutate({ value })}
          submitTelegramTwoStepPassword={value => submitTelegramTwoStepPassword.mutate({ value })}
          startTelegramWorker={() => startTelegramWorker.mutate()}
          stopTelegramWorker={() => stopTelegramWorker.mutate()}
          pauseTelegramWorker={() => pauseTelegramWorker.mutate()}
          resumeTelegramWorker={() => resumeTelegramWorker.mutate()}
          runBaseline={() => operationalBaseline.mutate()}
          baselineRunning={operationalBaseline.isPending}
          baselineConsole={baselineConsole}
          runStage1SelfTest={() => stage1SelfTest.mutate()}
          stage1SelfTestRunning={stage1SelfTest.isPending}
          stage1Console={stage1Console}
          runStage2SelfTest={() => stage2SelfTest.mutate()}
          stage2SelfTestRunning={stage2SelfTest.isPending}
          stage2Console={stage2Console}
          runProviderFaultSelfTest={() => providerFaultSelfTest.mutate()}
          providerFaultSelfTestRunning={providerFaultSelfTest.isPending}
          providerFaultConsole={providerFaultConsole}
          runPrivateBackup={() => privateBackup.mutate()}
          privateBackupRunning={privateBackup.isPending}
          privateBackups={privateBackups.data ?? []}
          selectedPrivateBackup={selectedPrivateBackup}
          setSelectedPrivateBackup={setSelectedPrivateBackup}
          requestPrivateRestore={() => {
            if (!selectedPrivateBackup) return toast.error("Select a backup first.");
            if (window.confirm("Restore this backup on the next Ryze start? Current live data will be preserved first, but the selected backup will replace the active database, files, configuration, and Telegram session.")) privateRestore.mutate({ backupPath: selectedPrivateBackup });
          }}
          privateRestoreRunning={privateRestore.isPending}
        />
      )}
      {activeView === "settings" && localBuild ? <><WatchdogActivityPanel activity={watchdogActivity.data} /><WatchdogRecoveryPanel incidents={watchdogIncidents.data ?? []} /></> : null}
      </div>
    </DashboardLayout>
  );
}

function recoveryStateClass(state: string) {
  if (state === "recovered") return "border border-emerald-300/20 bg-emerald-300/10 text-emerald-200";
  if (state === "rollback_required") return "border border-rose-300/20 bg-rose-300/10 text-rose-200";
  return "border border-amber-300/20 bg-amber-300/10 text-amber-200";
}

function notificationStatusLabel(status: string) {
  return status === "queued" ? "queue attempted; delivery unconfirmed" : status.replaceAll("_", " ");
}

function WatchdogActivityPanel({ activity }: { activity?: { state: string; pid: number | null; activity: string | null; currentService: string | null; updatedAt: string | null; lastCheckAt: string | null; serviceStatuses: Partial<Record<string, string>>; failureCounts: Partial<Record<string, number>>; restartCounts: Partial<Record<string, number>>; rollbackRequired: boolean } }) {
  const labels: Record<string, string> = { running: "Running", stopped: "Stopped — review needed", stale: "Heartbeat is old", not_detected: "Not detected", unavailable: "Status unavailable" };
  const tone = activity?.state === "running" ? "text-emerald-200" : activity?.state === "stopped" || activity?.state === "unavailable" ? "text-rose-200" : "text-amber-200";
  const services = ["ryze", "opencode", "freellmapi", "browser_bridge"];
  return (
    <section className="mt-4 rounded-[1.5rem] border border-cyan-300/15 bg-cyan-300/[0.035] p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-cyan-100">Watchdog activity</h2>
        <Badge className="border border-cyan-300/20 bg-cyan-300/10 text-cyan-100">{labels[activity?.state ?? ""] ?? "Checking…"}</Badge>
      </div>
      <p className="mt-2 text-xs leading-5 text-slate-400">This is read from the watchdog’s local heartbeat. If no heartbeat is found, it may mean the watchdog is not running or the installed version does not yet publish status.</p>
      <div className="mt-3 grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
        <div><span className="text-slate-500">Process / current action</span><p className={`mt-1 font-medium ${tone}`}>{activity?.pid ? `PID ${activity.pid}` : "Not confirmed"}{activity?.activity ? ` · ${activity.activity.replaceAll("_", " ")}` : ""}{activity?.currentService ? ` · ${activity.currentService.replaceAll("_", " ")}` : ""}</p></div>
        <div><span className="text-slate-500">Last heartbeat</span><p className="mt-1 text-slate-300">{formatDate(activity?.updatedAt)}</p></div>
        <div><span className="text-slate-500">Last health check</span><p className="mt-1 text-slate-300">{formatDate(activity?.lastCheckAt)}</p></div>
        <div><span className="text-slate-500">Restart activity</span><p className="mt-1 text-slate-300">{services.map(service => `${service.replaceAll("_", " ")}: ${activity?.restartCounts?.[service] ?? 0}`).join(" · ")}</p></div>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">{services.map(service => <Badge key={service} className="border border-white/10 bg-white/[0.04] text-slate-300">{service.replaceAll("_", " ")}: {activity?.serviceStatuses?.[service]?.replaceAll("_", " ") ?? "No check yet"}{typeof activity?.failureCounts?.[service] === "number" ? ` · ${activity.failureCounts[service]} failures` : ""}</Badge>)}</div>
      {activity?.rollbackRequired ? <p className="mt-3 text-xs font-medium text-rose-200">The watchdog reached its retry limit and stopped automatic recovery.</p> : null}
    </section>
  );
}

function WatchdogRecoveryPanel({ incidents }: { incidents: Array<{ incidentId: string; serviceKey: string; state: string; attempt: number; probeStatus: string; installedRevision: string; notificationStatus: string; createdAt: Date | string }> }) {
  return (
    <section className="mt-4 rounded-[1.5rem] border border-amber-300/15 bg-amber-300/[0.035] p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-amber-100">Recovery history</h2>
        <Badge className="border border-amber-300/20 bg-amber-300/10 text-amber-200">{incidents.length} recent</Badge>
      </div>
      <p className="mt-2 text-xs leading-5 text-slate-400">These records show what the local watchdog checked or restarted. “Rollback required” means Ryze stopped retrying and needs your review; it never rolls back files by itself.</p>
      {incidents.length ? <div className="mt-3 space-y-2">{incidents.slice(0, 10).map(incident => <div key={incident.incidentId} className="rounded-lg border border-white/[0.07] bg-black/10 px-3 py-2 text-[11px] text-slate-300"><div className="flex flex-wrap items-center justify-between gap-2"><strong>{incident.serviceKey.replaceAll("_", " ")}</strong><Badge className={recoveryStateClass(incident.state)}>{incident.state.replaceAll("_", " ")}</Badge></div><p className="mt-1 text-slate-400">Attempt {incident.attempt}/3 · check: {incident.probeStatus} · build: {incident.installedRevision} · {formatDate(incident.createdAt)}</p><p className="mt-1 text-slate-500">Telegram notice: {notificationStatusLabel(incident.notificationStatus)}</p></div>)}</div> : <p className="mt-3 text-xs text-slate-500">No recovery incidents have been recorded.</p>}
    </section>
  );
}

function IntegrationStatusBanner({
  status,
}: {
  status?: { openCode: string; freeLlmApi: string; chatReady: boolean };
}) {
  const gatewayMessage =
    status?.freeLlmApi === "connected"
      ? "Models API responding"
      : status?.freeLlmApi === "unauthorized"
        ? "Key rejected — reconfigure the key"
      : status?.freeLlmApi === "unavailable"
          ? "Not reachable — check the configured gateway"
          : "Not configured — add a gateway profile in Settings";
  const openCodeMessage =
    status?.openCode === "connected" ? "Running" : "Offline — restart Ryze";
  const guidance = !status
    ? "Checking the local chat services…"
    : status.chatReady
      ? "OpenCode is running and FreeLLMAPI’s models endpoint responds. This check does not test a model reply; send a prompt to verify chat."
      : status.freeLlmApi === "not_configured"
        ? "Safe local demo actions remain available. Add and activate a gateway profile in Ryze Settings, then restart Ryze to enable AI chat."
        : "AI chat is unavailable until OpenCode and the FreeLLMAPI models endpoint respond. Local demo actions remain available; chat errors will be recorded clearly.";
  return (
    <section className="ryze-glass mx-auto mb-5 flex max-w-7xl flex-col gap-2 rounded-2xl px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
        <span className="font-semibold text-slate-200">
          OpenCode:{" "}
          <span
            className={
              status?.openCode === "connected"
                ? "text-emerald-300"
                : "text-amber-300"
            }
          >
            {status ? openCodeMessage : "Checking…"}
          </span>
        </span>
        <span className="font-semibold text-slate-200">
          FreeLLMAPI:{" "}
          <span
            className={
              status?.freeLlmApi === "connected"
                ? "text-emerald-300"
                : "text-amber-300"
            }
          >
            {status ? gatewayMessage : "Checking…"}
          </span>
        </span>
      </div>
      <p className="text-xs leading-5 text-slate-500">{guidance}</p>
    </section>
  );
}

function IntegrationSettingsCard({
  status,
  configure: _configure,
  saving: _saving,
  profiles,
  saveProfile,
  savingProfile,
  selectProfile,
  deleteProfile,
  exportProfiles,
  importProfiles,
}: {
  status?: { openCode: string; freeLlmApi: string; chatReady: boolean };
  configure: (input: { baseUrl: string; apiKey: string }) => void;
  saving: boolean;
  profiles: Array<{ id: string; label: string; baseUrl: string; apiKeyMask: string; selected: boolean }>;
  saveProfile: (input: { label: string; baseUrl: string; apiKey: string; selected: boolean }) => void;
  savingProfile: boolean;
  selectProfile: (id: string) => void;
  deleteProfile: (id: string) => void;
  exportProfiles: (passphrase: string) => Promise<void>;
  importProfiles: (input: { serialized: string; passphrase: string }) => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [label, setLabel] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const gateway =
    status?.freeLlmApi === "connected"
      ? "Models API responding"
      : status?.freeLlmApi === "unauthorized"
        ? "Key rejected"
        : status?.freeLlmApi === "unavailable"
          ? "Not reachable"
          : "Not configured — use a profile below";
  const openCode =
    status?.openCode === "connected"
      ? "Running"
      : status
        ? "Offline"
        : "Checking…";
  return (
    <section className="rounded-[1.5rem] border border-cyan-300/10 bg-cyan-300/[0.04] p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-cyan-100">
          <Network className="size-4 text-cyan-300" /> OpenCode + FreeLLMAPI
        </div>
        <Button asChild type="button" variant="outline" className="border-cyan-300/20 text-cyan-100 hover:bg-cyan-300/10">
          <a href="http://127.0.0.1:31415/" target="_blank" rel="noopener noreferrer">
            <ExternalLink className="size-4" /> FreeLLMAPI Dashboard
          </a>
        </Button>
      </div>
      <div className="mt-4 space-y-2 text-xs text-slate-400">
        <p>
          OpenCode: <span className="text-slate-200">{openCode}</span>
        </p>
        <p>
          FreeLLMAPI models endpoint: <span className="text-slate-200">{gateway}</span>
        </p>
      </div>
      <div className="mt-4 space-y-2">
        {profiles.map(profile => <div key={profile.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.07] bg-black/10 px-3 py-3 text-xs">
          <div><p className="font-semibold text-slate-200">{profile.label} {profile.selected ? <span className="ml-2 text-emerald-300">active</span> : null}</p><p className="mt-1 text-slate-500">{profile.baseUrl} · FreeLLMAPI-managed selection · {profile.apiKeyMask}</p></div>
          <div className="flex gap-2"><Button type="button" variant="outline" disabled={profile.selected} onClick={() => selectProfile(profile.id)} className="border-white/10 text-slate-200">Use</Button><Button type="button" variant="outline" onClick={() => deleteProfile(profile.id)} className="border-rose-300/20 text-rose-200">Remove</Button></div>
        </div>)}
        {!profiles.length ? <p className="rounded-xl border border-dashed border-white/10 px-3 py-3 text-xs text-slate-500">No saved profiles yet. Add the gateway connection used by this Ryze installation.</p> : null}
      </div>
      <form
        className="mt-4 space-y-3"
        onSubmit={event => {
          event.preventDefault();
          saveProfile({ label: label || "FreeLLMAPI profile", baseUrl, apiKey, selected: true });
          setApiKey("");
        }}
      >
        <Input value={label} onChange={event => setLabel(event.target.value)} placeholder="Profile name, e.g. Local gateway" aria-label="FreeLLMAPI profile name" />
        <Input value={baseUrl} onChange={event => setBaseUrl(event.target.value)} placeholder="https://gateway.example/v1" aria-label="FreeLLMAPI base URL" required />
        <Input value={apiKey} onChange={event => setApiKey(event.target.value)} placeholder="API key (write-only)" aria-label="FreeLLMAPI API key" type="password" minLength={8} maxLength={512} required autoComplete="new-password" />
        <Button type="submit" disabled={_saving || savingProfile} className="w-full rounded-xl bg-cyan-500 text-slate-950 hover:bg-cyan-400">
          {_saving || savingProfile ? <Loader2 className="mr-2 size-4 animate-spin" /> : <KeyRound className="mr-2 size-4" />}
          Save and use profile
        </Button>
      </form>
      <div className="mt-4 grid gap-2 sm:grid-cols-2"><Input value={passphrase} onChange={event => setPassphrase(event.target.value)} placeholder="Export/import passphrase (12+ chars)" type="password" /><div className="flex gap-2"><Button type="button" disabled={passphrase.length < 12} onClick={() => void exportProfiles(passphrase)} className="flex-1 bg-white/[0.08] text-slate-100">Export</Button><Button type="button" disabled={passphrase.length < 12} onClick={() => fileInput.current?.click()} className="flex-1 bg-white/[0.08] text-slate-100">Import</Button></div></div>
      <input ref={fileInput} type="file" accept="application/json,.json" className="hidden" onChange={async event => { const file = event.target.files?.[0]; if (!file) return; importProfiles({ serialized: await file.text(), passphrase }); event.target.value = ""; }} />
      <p className="mt-3 text-xs leading-5 text-slate-400">
        Profiles are owner-scoped and show only masked keys. Ryze stores the gateway URL and encrypted connection credential; all upstream provider keys, model settings, and automatic selection remain managed by FreeLLMAPI. Restart Ryze after saving so OpenCode reloads the selected connection. The status above checks the models endpoint only; send a prompt from the workspace to verify an actual model reply.
      </p>
    </section>
  );
}

function Metric({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: "cyan" | "emerald" | "rose";
}) {
  const colors = {
    cyan: "text-cyan-200",
    emerald: "text-emerald-200",
    rose: "text-rose-200",
  };
  return (
    <div className="rounded-xl border border-white/[0.06] bg-white/[0.03] px-2 py-2 text-center">
      <div className={cn("text-lg font-semibold", colors[tone])}>{value}</div>
      <div className="mt-0.5 text-[9px] font-bold uppercase tracking-[0.12em] text-slate-600">
        {label}
      </div>
    </div>
  );
}

function Workspace({
  prompt,
  setPrompt,
  submitTask,
  submitting,
  scopedTasks,
  logsFor,
  activeSession,
  onNewSession,
  creatingSession,
  onDeleteSession,
  onSummarizeSession,
  uploadInput,
  onSelectFile,
  uploading,
  files,
  chatReady,
  pendingApprovals,
  resolvingApproval,
  onResolveApproval,
}: {
  prompt: string;
  setPrompt: (value: string) => void;
  submitTask: () => void;
  submitting: boolean;
  scopedTasks: any[];
  logsFor: (taskId: string) => any[];
  activeSession: any;
  onNewSession: () => void;
  creatingSession: boolean;
  onDeleteSession: () => void;
  onSummarizeSession: () => void;
  uploadInput: React.RefObject<HTMLInputElement | null>;
  onSelectFile: (event: ChangeEvent<HTMLInputElement>) => void;
  uploading: boolean;
  files: any[];
  chatReady: boolean;
  pendingApprovals: any[];
  resolvingApproval: boolean;
  onResolveApproval: (id: string, decision: "approved" | "denied") => void;
}) {
  const conversation = [...scopedTasks].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  const conversationViewport = useRef<HTMLDivElement>(null);
  const conversationTail = conversation.map(task => `${task.id}:${task.status}:${task.summary ?? ""}`).join("|");
  const activeFileNames = files.slice(0, 3).map(file => file.originalName);
  useEffect(() => {
    const viewport = conversationViewport.current;
    if (!viewport) return;
    const frame = window.requestAnimationFrame(() => {
      viewport.scrollTo({ top: viewport.scrollHeight, behavior: "smooth" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [conversationTail]);
  return (
    <div className="mx-auto flex h-full min-h-0 w-full max-w-screen-2xl flex-col gap-3 sm:gap-4">
      <section className="flex shrink-0 flex-col justify-between gap-4 border-b border-white/[0.07] pb-4 sm:flex-row sm:items-center">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-cyan-200"><span className="size-1.5 rounded-full bg-emerald-300" />{chatReady ? "AI services reachable" : "Safe workspace"}</div>
          <h1 className="mt-2 truncate text-3xl font-semibold tracking-[-0.04em] text-white">{activeSession?.name || "New conversation"}</h1>
          <p className="mt-1 text-sm text-slate-500">Your conversation, task results, files, and approved context in one place.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={onSummarizeSession} disabled={!activeSession || !conversation.length} className="rounded-xl border-white/10 bg-white/[0.03] text-slate-200 hover:bg-white/[0.08]"><BrainCircuit className="mr-2 size-4" />Save context</Button>
          <Button variant="outline" onClick={onDeleteSession} disabled={!activeSession} className="rounded-xl border-rose-300/15 bg-rose-300/[0.03] text-rose-200 hover:bg-rose-300/[0.1]"><Trash2 className="mr-2 size-4" />Delete</Button>
          <Button onClick={onNewSession} disabled={creatingSession} className="rounded-xl bg-white text-slate-950 hover:bg-cyan-100"><Plus className="mr-2 size-4" />{creatingSession ? "Opening…" : "New chat"}</Button>
        </div>
      </section>
      <section className="min-h-0 flex-1">
        <div className="ryze-glass flex h-full min-h-0 flex-col overflow-hidden rounded-[1.5rem]">
          <div className="flex items-center justify-between border-b border-white/[0.07] px-5 py-4"><div><p className="text-sm font-semibold text-white">Conversation</p><p className="text-xs text-slate-500">{conversation.length ? `${conversation.length} exchange${conversation.length === 1 ? "" : "s"}` : "Start a new thread with Ryze"}</p></div><Badge className="border border-cyan-300/15 bg-cyan-300/[0.06] text-cyan-200">Owner scoped</Badge></div>
          {pendingApprovals.length ? <div className="border-b border-amber-300/15 bg-amber-300/[0.05] px-5 py-4 sm:px-8"><p className="text-sm font-semibold text-amber-100">Ryze is waiting for owner approval</p><div className="mt-3 space-y-2">{pendingApprovals.map(request => <div key={request.id} className="flex flex-col gap-3 rounded-xl border border-amber-300/10 bg-black/10 p-3 sm:flex-row sm:items-center sm:justify-between"><div className="min-w-0 text-xs text-amber-100/80"><p className="font-semibold text-amber-50">{request.toolName.replace(/_/g, " ")} · {request.risk}</p><p className="mt-1 truncate text-amber-100/60">Session {request.sessionId} · arguments: {request.argumentKeys.join(", ") || "none"}</p></div><div className="flex shrink-0 gap-2"><Button type="button" onClick={() => onResolveApproval(request.id, "denied")} disabled={resolvingApproval} variant="outline" className="rounded-lg border-rose-300/20 bg-rose-300/[0.05] px-3 text-xs text-rose-100 hover:bg-rose-300/[0.12]">Deny</Button><Button type="button" onClick={() => onResolveApproval(request.id, "approved")} disabled={resolvingApproval} className="rounded-lg bg-amber-300 px-3 text-xs font-semibold text-slate-950 hover:bg-amber-200">Approve</Button></div></div>)}</div><p className="mt-2 text-[11px] text-amber-100/50">Approval applies only to the exact owner-scoped tool input shown by its digest in the audit record, and is consumed once.</p></div> : null}
          <div ref={conversationViewport} className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-5 py-6 sm:px-8">
            {!conversation.length ? <div className="flex min-h-[420px] flex-col items-center justify-center text-center"><div className="flex size-14 items-center justify-center rounded-2xl bg-cyan-300/10"><Sparkles className="size-7 text-cyan-200" /></div><h2 className="mt-5 text-xl font-semibold text-white">What would you like to work on?</h2><p className="mt-2 max-w-md text-sm leading-6 text-slate-500">Ask normally, correct Ryze when it misunderstands, or attach a file for a safe local task.</p></div> : conversation.map(task => <ConversationTurn key={task.id} task={task} logs={logsFor(task.id)} />)}
          </div>
          <form onSubmit={event => { event.preventDefault(); submitTask(); }} className="shrink-0 border-t border-white/[0.07] bg-[#0b101b]/95 p-3 backdrop-blur-xl sm:p-4">
            <input ref={uploadInput} type="file" className="hidden" onChange={onSelectFile} accept=".txt,.md,.csv,.json,.pdf,.docx,.png,.jpg,.jpeg" />
            <div className="rounded-2xl border border-white/10 bg-[#080c15]/80 p-2.5 focus-within:border-cyan-300/30"><Textarea value={prompt} onChange={event => setPrompt(event.target.value)} onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); if (!submitting && prompt.trim().length >= 2) submitTask(); } }} placeholder={chatReady ? "Message Ryze…" : "Describe a safe task…"} className="min-h-16 resize-none border-0 bg-transparent px-1 py-1 text-sm leading-6 shadow-none focus-visible:ring-0" /><div className="mt-2 flex items-center justify-between gap-2"><div className="flex min-w-0 items-center gap-2 text-xs text-slate-500"><button type="button" onClick={() => uploadInput.current?.click()} disabled={uploading} className="inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-1.5 hover:bg-white/[0.06] hover:text-slate-200"><Paperclip className="size-3.5" />{uploading ? "Uploading…" : "Attach file"}</button><span className="hidden truncate sm:inline">Enter to send · Shift+Enter for a new line</span></div><Button type="submit" disabled={submitting || prompt.trim().length < 2} className="shrink-0 rounded-xl bg-gradient-to-r from-cyan-400 via-blue-500 to-violet-500 px-4 font-semibold text-white">{submitting ? <Loader2 className="size-4 animate-spin" /> : <Bot className="mr-2 size-4" />}{submitting ? null : "Send"}</Button></div></div>
            {activeFileNames.length ? <p className="mt-1.5 text-xs text-slate-500">Recent files: {activeFileNames.join(" · ")}</p> : null}
          </form>
        </div>
      </section>
    </div>
  );
}

function ConversationTurn({ task, logs }: { task: any; logs: any[] }) {
  const isFailure = task.status === "FAILED";
  return <div className="space-y-3"><div className="flex justify-end"><div className="max-w-[96%] rounded-2xl rounded-tr-md bg-cyan-300 px-4 py-3 text-sm leading-6 text-slate-950"><p className="whitespace-pre-wrap">{task.prompt}</p></div></div><div className="flex gap-3"><div className={cn("mt-1 flex size-8 shrink-0 items-center justify-center rounded-xl", isFailure ? "bg-rose-300/10" : "bg-violet-300/10")}><Sparkles className={cn("size-4", isFailure ? "text-rose-300" : "text-violet-200")} /></div><div className="min-w-0 max-w-[96%] rounded-2xl rounded-tl-md border border-white/[0.07] bg-white/[0.04] px-4 py-3"><div className="mb-2 flex flex-wrap items-center gap-2 text-[10px] uppercase tracking-[0.12em] text-slate-600"><span>{task.action.replace(/_/g, " ")}</span><span>·</span><span>{formatDate(task.createdAt)}</span><Badge className={cn("rounded-full border px-2 py-0.5 text-[10px]", statusTone(task.status))}>{task.status}</Badge></div><p className="whitespace-pre-wrap text-sm leading-6 text-slate-300">{task.summary || "Ryze is preparing a safe delegate instruction."}</p>{logs.length ? <details className="mt-3 border-t border-white/[0.07] pt-2"><summary className="cursor-pointer text-xs text-slate-500">View activity</summary><div className="mt-2 space-y-1.5">{logs.map(log => <p key={log.id} className="text-xs leading-5 text-slate-500"><span className="font-semibold uppercase text-slate-600">{log.actor}: </span>{log.message}</p>)}</div></details> : null}</div></div></div>;
}

function TaskSection({
  title,
  subtitle,
  icon,
  empty,
  tasks,
  logsFor,
}: {
  title: string;
  subtitle: string;
  icon: React.ReactNode;
  empty: string;
  tasks: any[];
  logsFor: (taskId: string) => any[];
}) {
  return (
    <section className="ryze-glass rounded-[1.5rem] p-5 sm:p-6">
      <div className="mb-5 flex items-start gap-3">
        <div className="mt-0.5 flex size-9 items-center justify-center rounded-xl bg-white/[0.04]">
          {icon}
        </div>
        <div>
          <h2 className="text-lg font-semibold tracking-[-0.02em] text-white">
            {title}
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>
        </div>
      </div>
      {tasks.length === 0 ? (
        <div className="rounded-xl border border-dashed border-white/10 bg-black/10 px-4 py-5 text-sm text-slate-500">
          {empty}
        </div>
      ) : (
        <div className="space-y-3">
          {tasks.map(task => (
            <TaskCard key={task.id} task={task} logs={logsFor(task.id)} />
          ))}
        </div>
      )}
    </section>
  );
}

function TaskCard({ task, logs }: { task: any; logs: any[] }) {
  const completion = Math.round(
    (task.completedSteps / Math.max(task.totalSteps, 1)) * 100
  );
  return (
    <details className="group rounded-2xl border border-white/[0.07] bg-black/10 open:bg-white/[0.025]">
      <summary className="cursor-pointer list-none px-4 py-4">
        <div className="flex items-start gap-3">
          <div className="mt-0.5">{taskIcon(task.status)}</div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="line-clamp-1 text-sm font-medium text-slate-100">
                {task.prompt}
              </span>
              <Badge
                className={cn(
                  "rounded-full border px-2 py-0.5 text-[10px] font-bold",
                  statusTone(task.status)
                )}
              >
                {task.status}
              </Badge>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
              <span>{task.action.replace(/_/g, " ")}</span>
              <span>{formatDate(task.createdAt)}</span>
              {task.retryCount ? <span>Retry {task.retryCount}/3</span> : null}
            </div>
            {task.status !== "FAILED" ? (
              <Progress
                value={completion || (task.status === "COMPLETED" ? 100 : 35)}
                className="mt-3 h-1.5 bg-white/[0.07]"
              />
            ) : null}
          </div>
          <ChevronRight className="mt-1 size-4 text-slate-500 transition-transform group-open:rotate-90" />
        </div>
      </summary>
      <div className="border-t border-white/[0.07] px-4 py-4">
        <p className="text-sm leading-6 text-slate-300">
          {task.summary || "Ryze is preparing a safe delegate instruction."}
        </p>
        <div className="mt-4 rounded-xl border border-white/[0.06] bg-[#070b13] px-3 py-3">
          <p className="mb-2 text-[10px] font-bold uppercase tracking-[0.15em] text-slate-600">
            Structured activity log
          </p>
          <div className="space-y-2">
            {logs.map(log => (
              <div key={log.id} className="flex gap-2 text-xs leading-5">
                <span
                  className={cn(
                    "mt-1.5 size-1.5 shrink-0 rounded-full",
                    log.level === "success"
                      ? "bg-emerald-300"
                      : log.level === "warning"
                        ? "bg-amber-300"
                        : log.level === "error"
                          ? "bg-rose-300"
                          : "bg-cyan-300"
                  )}
                />
                <span className="font-semibold uppercase text-slate-500">
                  {log.actor}
                </span>
                <span className="text-slate-400">{log.message}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </details>
  );
}

function MemoryView({ memory, skills }: { memory: any[]; skills: any[] }) {
  const core = memory.filter(entry => entry.scope === "core");
  const evolving = memory.filter(entry => entry.scope === "evolving");
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeading
        eyebrow="Persistent intelligence"
        title="Memory vault"
        copy="Core preferences never expire; evolving records capture successful workflow patterns and safe failure lessons."
      />
      <div className="grid gap-5 lg:grid-cols-2">
        <MemoryPanel
          title="Core memory"
          entries={core}
          empty="Save a preference with “remember …” to create your first permanent entry."
        />
        <MemoryPanel
          title="Evolving memory"
          entries={evolving}
          empty="Completed safe workflows automatically add learning records here."
        />
      </div>
      <section className="ryze-glass mt-5 rounded-[1.5rem] p-5 sm:p-6">
        <div className="mb-5 flex items-center gap-3">
          <div className="flex size-9 items-center justify-center rounded-xl bg-white/[0.04]">
            <Gauge className="size-5 text-violet-300" />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-white">Skill tree</h2>
            <p className="text-xs text-slate-500">
              Successful safe steps earn 10 XP. Blocked actions preserve the
              safety signal and deduct 2 XP from their domain.
            </p>
          </div>
        </div>
        {skills.length === 0 ? (
          <p className="rounded-xl border border-dashed border-white/10 px-4 py-5 text-sm text-slate-500">
            Run a supported demo action to establish skill progression.
          </p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {skills.map(skill => (
              <div
                key={skill.id}
                className="rounded-2xl border border-white/[0.07] bg-black/10 p-4"
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold capitalize text-slate-100">
                    {skill.domain}
                  </span>
                  <span className="text-xs font-bold text-violet-300">
                    Lv {skill.level}
                  </span>
                </div>
                <div className="mt-3 flex items-center justify-between text-xs text-slate-500">
                  <span>{skill.xp} XP</span>
                  <span>{skill.successCount} successful</span>
                </div>
                <Progress
                  value={skill.xp % 100}
                  className="mt-3 h-1.5 bg-white/[0.07]"
                />
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function MemoryPanel({
  title,
  entries,
  empty,
}: {
  title: string;
  entries: any[];
  empty: string;
}) {
  return (
    <section className="ryze-glass rounded-[1.5rem] p-5 sm:p-6">
      <div className="mb-5 flex items-center gap-3">
        <div className="flex size-9 items-center justify-center rounded-xl bg-white/[0.04]">
          <BrainCircuit className="size-5 text-cyan-300" />
        </div>
        <h2 className="text-lg font-semibold text-white">{title}</h2>
      </div>
      {entries.length === 0 ? (
        <p className="rounded-xl border border-dashed border-white/10 px-4 py-5 text-sm text-slate-500">
          {empty}
        </p>
      ) : (
        <div className="space-y-3">
          {entries.map(entry => (
            <div
              key={entry.id}
              className="rounded-2xl border border-white/[0.07] bg-black/10 p-4"
            >
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs font-semibold capitalize text-cyan-200">
                  {entry.kind.replace(/_/g, " ")}
                </span>
                <span className="text-[11px] text-slate-600">
                  {formatDate(entry.createdAt)}
                </span>
              </div>
              <p className="mt-2 text-sm leading-6 text-slate-300">
                {entry.content}
              </p>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function FilesView({
  files,
  uploadInput,
  onSelectFile,
  uploading,
  onDeleteFile,
  deletingFile,
}: {
  files: any[];
  uploadInput: React.RefObject<HTMLInputElement | null>;
  onSelectFile: (event: ChangeEvent<HTMLInputElement>) => void;
  uploading: boolean;
  onDeleteFile: (fileId: string) => void;
  deletingFile: boolean;
}) {
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeading
        eyebrow="Portable object storage"
        title="File manifest"
        copy="Uploaded and generated files are deleted automatically 30 days after creation. Delete removes a file from active local storage sooner; it does not erase prior backups, task logs, or copies already sent to Telegram."
      />
      <section className="ryze-glass rounded-[1.5rem] p-5 sm:p-6">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h2 className="text-lg font-semibold text-white">
              Secure file intake
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              TXT, MD, CSV, JSON, PDF, DOCX, PNG, and JPEG. Maximum 5 MB.
            </p>
          </div>
          <div className="relative">
            <CloudUpload className="pointer-events-none absolute left-3 top-1/2 z-10 size-4 -translate-y-1/2 text-cyan-300" />
            <input
              ref={uploadInput}
              aria-label="Upload sandbox document"
              type="file"
              disabled={uploading}
              className="h-10 max-w-full cursor-pointer rounded-xl border border-cyan-300/20 bg-cyan-300/[0.06] py-1 pl-9 pr-2 text-xs text-slate-300 file:mr-3 file:h-7 file:cursor-pointer file:rounded-lg file:border-0 file:bg-gradient-to-r file:from-cyan-400 file:to-blue-500 file:px-3 file:text-xs file:font-semibold file:text-white hover:border-cyan-300/40 disabled:cursor-not-allowed disabled:opacity-70"
              onChange={onSelectFile}
              accept=".txt,.md,.csv,.json,.pdf,.docx,.png,.jpg,.jpeg"
            />
          </div>
        </div>
      </section>
      <section className="ryze-glass mt-5 rounded-[1.5rem] p-5 sm:p-6">
        {files.length === 0 ? (
          <div className="flex flex-col items-center rounded-2xl border border-dashed border-white/10 px-6 py-14 text-center">
            <FolderOpen className="size-8 text-slate-600" />
            <p className="mt-4 text-sm font-medium text-slate-300">
              Your portable file manifest is empty.
            </p>
            <p className="mt-1 max-w-sm text-xs leading-5 text-slate-500">
              Upload a test document, then ask Nerd to inspect uploaded metadata
              or generate a Markdown note.
            </p>
          </div>
        ) : (
          <div className="overflow-hidden rounded-2xl border border-white/[0.07]">
            <div className="grid grid-cols-[minmax(0,1fr)_110px_150px] gap-4 border-b border-white/[0.07] bg-white/[0.03] px-4 py-3 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-500">
              <span>File</span>
              <span>Source</span>
              <span>Actions</span>
            </div>
            {files.map(file => (
              <div
                key={file.id}
                className="grid grid-cols-[minmax(0,1fr)_110px_150px] items-center gap-4 border-b border-white/[0.06] px-4 py-4 last:border-0"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <FileText className="size-4 shrink-0 text-cyan-300" />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-slate-100">
                      {file.originalName}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      {file.mimeType} · {file.byteSize.toLocaleString()} bytes ·{" "}
                      {formatDate(file.createdAt)}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      Auto-deletes {formatDate(new Date(new Date(file.createdAt).getTime() + FILE_RETENTION_MS))}
                    </p>
                  </div>
                </div>
                <Badge className="w-fit border border-white/10 bg-white/[0.04] text-slate-300 hover:bg-white/[0.04]">
                  {file.source}
                </Badge>
                <div className="flex items-center gap-3">
                  <a
                    href={file.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-semibold text-cyan-300 hover:text-white"
                  >
                    <Download className="size-3.5" />
                    Open
                  </a>
                  <button
                    type="button"
                    disabled={deletingFile}
                    aria-label={`Delete ${file.originalName}`}
                    title="Delete this file now"
                    onClick={() => {
                      if (window.confirm(`Delete ${file.originalName} and its active local bytes now? This cannot be undone. Existing backups, task logs, or copies already sent to Telegram are not affected.`)) onDeleteFile(file.id);
                    }}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-rose-300 hover:text-rose-200 disabled:opacity-50"
                  >
                    <Trash2 className="size-3.5" />
                    Delete
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function TelegramSubadminEditor({
  record,
  save,
  remove,
}: {
  record: { telegramUserId: string; displayName: string; permission: "chat_only" | "assistant" | "operations"; version: number };
  save: (input: { telegramUserId: string; displayName: string; permission: "chat_only" | "assistant" | "operations" }) => void;
  remove: (input: { telegramUserId: string }) => void;
}) {
  const [displayName, setDisplayName] = useState(record.displayName);
  const [permission, setPermission] = useState(record.permission);
  useEffect(() => { setDisplayName(record.displayName); setPermission(record.permission); }, [record.displayName, record.permission]);
  return (
    <div className="grid gap-2 rounded-lg border border-white/[0.07] bg-black/10 p-3 sm:grid-cols-[1fr_1.3fr_1fr_auto_auto] sm:items-center">
      <span className="font-mono text-xs text-slate-300">{record.telegramUserId}</span>
      <Input value={displayName} maxLength={80} onChange={event => setDisplayName(event.target.value)} aria-label={`Display name for ${record.telegramUserId}`} className="border-white/10 bg-black/20 text-slate-100" />
      <select value={permission} onChange={event => setPermission(event.target.value as typeof permission)} aria-label={`Permission for ${record.telegramUserId}`} className="h-10 rounded-md border border-white/10 bg-slate-950 px-3 text-sm text-slate-100">
        <option value="chat_only">Chat only</option><option value="assistant">Assistant</option><option value="operations">Operations</option>
      </select>
      <Button onClick={() => save({ telegramUserId: record.telegramUserId, displayName, permission })} disabled={!displayName.trim()} className="bg-white/[0.08] text-slate-100 hover:bg-white/[0.14]">Save</Button>
      <Button onClick={() => remove({ telegramUserId: record.telegramUserId })} variant="outline" className="border-rose-300/20 text-rose-200 hover:bg-rose-300/10">Remove</Button>
      <p className="text-[10px] text-slate-500 sm:col-span-full">Access version {record.version}. Saving a changed name or role starts a fresh dedicated Ryze session.</p>
    </div>
  );
}

function TelegramSubadminManager({
  subadmins = [],
  save,
  remove,
}: {
  subadmins?: Array<{ telegramUserId: string; displayName: string; permission: "chat_only" | "assistant" | "operations"; version: number }>;
  save: (input: { telegramUserId: string; displayName: string; permission: "chat_only" | "assistant" | "operations" }) => void;
  remove: (input: { telegramUserId: string }) => void;
}) {
  const [telegramUserId, setTelegramUserId] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [permission, setPermission] = useState<"chat_only" | "assistant" | "operations">("chat_only");
  return (
    <div className="mt-4 rounded-xl border border-white/[0.07] bg-black/10 p-3">
      <div className="flex items-center justify-between gap-3"><span className="text-xs font-semibold text-slate-200">Sub-admins</span><Badge className="border border-violet-300/20 bg-violet-300/10 text-violet-200">{subadmins.length} active</Badge></div>
      <p className="mt-2 text-[11px] leading-5 text-slate-500">Only the permanent owner can manage this list. Add a positive numeric Telegram user ID or a Telegram @username. Numeric IDs are stable if a person changes their username. Each identity has an isolated private session.</p>
      <div className="mt-3 space-y-2">
        {subadmins.map(record => <TelegramSubadminEditor key={record.telegramUserId} record={record} save={save} remove={remove} />)}
        {!subadmins.length ? <p className="text-xs text-slate-500">No sub-admins have been added.</p> : null}
      </div>
      <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_1.2fr_1fr_auto] sm:items-center">
        <Input value={telegramUserId} inputMode="text" autoCapitalize="none" autoComplete="off" autoCorrect="off" spellCheck={false} maxLength={33} onChange={event => setTelegramUserId(event.target.value.trim().startsWith("@") ? `@${event.target.value.slice(1).replace(/[^A-Za-z0-9_]/g, "")}` : event.target.value.replace(/\D/g, ""))} placeholder="Numeric Telegram ID or @username" className="border-white/10 bg-black/20 text-slate-100" />
        <Input value={displayName} maxLength={80} onChange={event => setDisplayName(event.target.value)} placeholder="Name Ryze should use" className="border-white/10 bg-black/20 text-slate-100" />
        <select value={permission} onChange={event => setPermission(event.target.value as typeof permission)} aria-label="New sub-admin permission" className="h-10 rounded-md border border-white/10 bg-slate-950 px-3 text-sm text-slate-100">
          <option value="chat_only">Chat only</option><option value="assistant">Assistant</option><option value="operations">Operations</option>
        </select>
        <Button onClick={() => { save({ telegramUserId, displayName, permission }); setTelegramUserId(""); setDisplayName(""); setPermission("chat_only"); }} disabled={!(/^[1-9]\d{0,31}$/.test(telegramUserId) || /^@[A-Za-z0-9_]{5,32}$/.test(telegramUserId)) || !displayName.trim()} className="bg-violet-400/15 text-violet-100 hover:bg-violet-400/25"><Plus className="mr-2 size-4" />Add sub-admin</Button>
      </div>
      <div className="mt-3 grid gap-2 text-[10px] leading-4 text-slate-500 sm:grid-cols-3">
        <p><strong className="text-slate-300">Chat only:</strong> chat only; no files, timers, status, or owner controls.</p>
        <p><strong className="text-slate-300">Assistant:</strong> chat, same-chat files, and explicit timer commands; no settings or worker controls.</p>
        <p><strong className="text-slate-300">Operations:</strong> Assistant access plus read-only worker health status.</p>
      </div>
    </div>
  );
}

function TelegramSettingsCard({
  control,
  bridge,
  saveAccount,
  removeAccount,
  setAdmin,
  saveSubadmin,
  removeSubadmin,
  setPermanentCode,
  issueCode,
  telegramCode,
  configureBridge,
  startLogin,
  submitLoginCode,
  submitTwoStepPassword,
  startWorker,
  stopWorker,
  pauseWorker,
  resumeWorker,
}: {
  control?: any;
  bridge?: any;
  saveAccount: (input: { label: string; phoneMasked: string; telegramUserId?: string; status?: "configured" | "authorized" | "paused" | "removed" }) => void;
  removeAccount: () => void;
  setAdmin: (telegramUserId: string) => void;
  saveSubadmin: (input: { telegramUserId: string; displayName: string; permission: "chat_only" | "assistant" | "operations" }) => void;
  removeSubadmin: (input: { telegramUserId: string }) => void;
  setPermanentCode: (code: string) => void;
  issueCode: () => void;
  telegramCode: { code: string; expiresAt: string } | null;
  configureBridge: (input: { apiId: string; apiHash: string; phone: string; workerId?: string }) => void;
  startLogin: () => void;
  submitLoginCode: (value: string) => void;
  submitTwoStepPassword: (value: string) => void;
  startWorker: () => void;
  stopWorker: () => void;
  pauseWorker: () => void;
  resumeWorker: () => void;
}) {
  const [label, setLabel] = useState(control?.account?.label ?? "");
  const [phoneMasked, setPhoneMasked] = useState(control?.account?.phoneMasked ?? "");
  const [accountId, setAccountId] = useState(control?.account?.telegramUserId ?? "");
  const [adminId, setAdminId] = useState(control?.access?.adminTelegramUserId ? String(control.access.adminTelegramUserId) : control?.access?.adminTelegramUsername ? `@${control.access.adminTelegramUsername}` : "");
  const [permanentCode, setPermanentCodeValue] = useState("");
  const [apiId, setApiId] = useState("");
  const [apiHash, setApiHash] = useState("");
  const [phone, setPhone] = useState("");
  const [loginValue, setLoginValue] = useState("");
  useEffect(() => {
    setLabel(control?.account?.label ?? "");
    setPhoneMasked(control?.account?.phoneMasked ?? "");
    setAccountId(control?.account?.telegramUserId ?? "");
    setAdminId(control?.access?.adminTelegramUserId ? String(control.access.adminTelegramUserId) : control?.access?.adminTelegramUsername ? `@${control.access.adminTelegramUsername}` : "");
  }, [control?.account?.label, control?.account?.phoneMasked, control?.account?.telegramUserId, control?.access?.adminTelegramUserId, control?.access?.adminTelegramUsername]);
  const expires = control?.access?.temporaryExpiresAt ? new Date(control.access.temporaryExpiresAt) : null;
  return (
    <section className="rounded-[1.5rem] border border-cyan-300/15 bg-cyan-300/[0.035] p-5 xl:col-span-2">
      <div className="flex items-center gap-2 text-sm font-semibold text-cyan-100"><UserRound className="size-4 text-cyan-300" /> Telegram account bridge</div>
      <p className="mt-3 text-xs leading-5 text-slate-400">Set up Telegram here; no separate configuration script is needed. Enter your API ID, API hash, and phone, prepare the local worker, complete Telegram’s login, then choose Start receiving. If any of those details change, Ryze removes the previous local session and requires a fresh login. That choice is saved for future Ryze restarts.</p>
      <div className="mt-4 rounded-xl border border-violet-300/15 bg-violet-300/[0.04] p-3">
        <div className="flex items-center justify-between gap-3"><span className="text-xs font-semibold text-slate-200">Connection wizard</span><Badge className="border border-violet-300/20 bg-violet-300/10 text-violet-200">{bridge?.phase ?? "not_configured"}</Badge></div>
        <p className="mt-2 text-[11px] leading-5 text-slate-500">{bridge?.message ?? "Enter the Telegram API details below to prepare the private local worker."}</p>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <Input value={apiId} onChange={event => setApiId(event.target.value)} placeholder="Telegram API ID" className="border-white/10 bg-black/20 text-slate-100" />
          <Input type="password" value={apiHash} onChange={event => setApiHash(event.target.value)} placeholder="Telegram API hash" className="border-white/10 bg-black/20 text-slate-100" />
          <Input value={phone} onChange={event => setPhone(event.target.value)} placeholder="Phone number, e.g. +60123456789" className="border-white/10 bg-black/20 text-slate-100" />
        </div>
        <p className="mt-2 text-[11px] leading-5 text-slate-500">Ryze authorizes the permanent admin identity below and configured sub-admin IDs. Other private-chat senders are ignored unless they send the exact recovery code, which grants one-hour temporary access. Sub-admins cannot use recovery codes to gain owner access. In groups where this Telegram account is a member, Ryze responds only when the admin or a sub-admin mentions or replies to Ryze.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button disabled={!apiId || !apiHash || !phone} onClick={() => configureBridge({ apiId, apiHash, phone })} className="bg-violet-400/15 text-violet-100 hover:bg-violet-400/25">Prepare Telegram</Button>
          <Button disabled={!bridge?.configured || bridge?.processRunning} onClick={startLogin} className="bg-cyan-400/15 text-cyan-100 hover:bg-cyan-400/25">Start login</Button>
          <Button disabled={!bridge?.configured || bridge?.phase !== "running"} onClick={stopWorker} variant="outline" className="border-rose-300/20 text-rose-200 hover:bg-rose-300/10">Stop worker</Button>
          <Button disabled={!bridge?.configured || bridge?.phase !== "authorized"} onClick={startWorker} className="bg-emerald-400/15 text-emerald-100 hover:bg-emerald-400/25">Start receiving</Button>
          <Button disabled={bridge?.phase !== "running"} onClick={pauseWorker} variant="outline" className="border-amber-300/20 text-amber-200 hover:bg-amber-300/10">Pause</Button>
          <Button disabled={bridge?.phase !== "paused"} onClick={resumeWorker} variant="outline" className="border-emerald-300/20 text-emerald-200 hover:bg-emerald-300/10">Resume</Button>
        </div>
        <p className="mt-2 text-[10px] text-slate-500">Login is a one-time interactive step. After successful login, choose Start receiving; the worker configuration and session are kept locally, and receiving will {bridge?.startOnRyzeStart ? "start automatically" : "stay off"} after Ryze restarts based on the last Start/Stop or Pause/Resume choice.</p>
        {(bridge?.phase === "awaiting_code" || bridge?.phase === "awaiting_2fa") ? <div className="mt-3 flex gap-2"><Input type={bridge.phase === "awaiting_2fa" ? "password" : "text"} value={loginValue} onChange={event => setLoginValue(event.target.value)} placeholder={bridge.phase === "awaiting_2fa" ? "Telegram two-step password" : "Telegram login code"} className="border-white/10 bg-black/20 text-slate-100" /><Button disabled={!loginValue} onClick={() => { (bridge.phase === "awaiting_2fa" ? submitTwoStepPassword : submitLoginCode)(loginValue); setLoginValue(""); }} className="bg-amber-400/15 text-amber-100 hover:bg-amber-400/25">Submit securely</Button></div> : null}
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <Input value={label} onChange={event => setLabel(event.target.value)} placeholder="Account label" className="border-white/10 bg-black/20 text-slate-100" />
        <Input value={phoneMasked} onChange={event => setPhoneMasked(event.target.value)} placeholder="Masked phone, e.g. +60••••89" className="border-white/10 bg-black/20 text-slate-100" />
        <Input value={accountId} onChange={event => setAccountId(event.target.value.trim())} placeholder="Account ID or @username (optional until login)" className="border-white/10 bg-black/20 text-slate-100" />
        <Button disabled={!label || !phoneMasked} onClick={() => saveAccount({ label, phoneMasked, telegramUserId: accountId || undefined, status: "configured" })} className="bg-cyan-400/15 text-cyan-100 hover:bg-cyan-400/25">{control?.account ? "Replace / save account" : "Add account"}</Button>
      </div>
      <div className="mt-4 rounded-xl border border-white/[0.07] bg-black/10 p-3">
        <div className="flex items-center justify-between gap-3"><span className="text-xs font-semibold text-slate-200">Permanent admin Telegram identity</span><Badge className="border border-cyan-300/20 bg-cyan-300/10 text-cyan-200">{control?.access?.adminTelegramUserId || control?.access?.adminTelegramUsername ? "configured" : "not set"}</Badge></div>
      <div className="mt-3 flex gap-2"><Input value={adminId} onChange={event => setAdminId(event.target.value.trim())} placeholder="Numeric ID or @username" className="border-white/10 bg-black/20 text-slate-100" /><Button disabled={!/^\d{1,32}$/.test(adminId) && !/^@[A-Za-z0-9_]{5,32}$/.test(adminId)} onClick={() => setAdmin(adminId)} className="bg-white/[0.08] text-slate-100 hover:bg-white/[0.14]">Save admin identity</Button></div>
        <p className="mt-2 text-[11px] leading-5 text-slate-500"><strong className="text-slate-300">Who:</strong> this is the sender identity allowed by default. Use a numeric ID or an exact Telegram username beginning with `@`. In a private chat or group, this sender-only rule is applied to every incoming message.</p>
        <TelegramSubadminManager subadmins={control?.subadmins ?? []} save={saveSubadmin} remove={removeSubadmin} />
        <div className="mt-3 flex gap-2"><Input type="password" value={permanentCode} onChange={event => setPermanentCodeValue(event.target.value)} placeholder="Permanent recovery code (6+ characters)" className="border-white/10 bg-black/20 text-slate-100" /><Button disabled={permanentCode.length < 6} onClick={() => { setPermanentCode(permanentCode); setPermanentCodeValue(""); }} className="bg-amber-400/15 text-amber-100 hover:bg-amber-400/25">Save recovery code</Button></div>
        <p className="mt-2 text-[11px] leading-5 text-slate-500">Store this code privately. To use it from Telegram, send only the exact code. Ryze stores only a hash and never writes the code to logs.</p>
      </div>
      <div className="mt-4 flex flex-wrap gap-2"><Button onClick={issueCode} className="bg-violet-400/15 text-violet-100 hover:bg-violet-400/25">Generate one-time code</Button><Button variant="outline" disabled={!control?.account && !bridge?.configured} onClick={removeAccount} className="border-rose-300/20 text-rose-200 hover:bg-rose-300/10"><Trash2 className="mr-2 size-4" />Reset Telegram session</Button></div>
      {telegramCode ? <div className="mt-3 rounded-xl border border-violet-300/20 bg-violet-300/[0.07] p-3"><p className="text-[11px] text-violet-100">Use this code only from the specific Telegram sender you want to authorize:</p><p className="mt-2 select-all font-mono text-lg font-bold tracking-wider text-white">{telegramCode.code}</p><p className="mt-1 text-[11px] text-violet-200">Expires {formatDate(telegramCode.expiresAt)}. It is shown only in this local dashboard.</p></div> : null}
      {expires ? <p className="mt-3 text-xs text-amber-200">Temporary sender: {control.access.temporaryTelegramUserId}; expires {formatDate(expires)}.</p> : null}
      <div className="mt-4 border-t border-white/[0.07] pt-4"><p className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-500">Telegram channel log</p><div className="mt-2 max-h-44 space-y-2 overflow-auto">{(control?.logs ?? []).slice(0, 20).map((log: any) => <div key={log.id} className="rounded-lg bg-black/10 px-3 py-2 text-[11px] text-slate-400"><span className="mr-2 font-semibold text-slate-300">{log.direction}</span>{log.status} · {log.messagePreview} · {formatDate(log.createdAt)}</div>)}{!control?.logs?.length ? <p className="text-xs text-slate-500">No Telegram events recorded.</p> : null}</div></div>
    </section>
  );
}

function BrowserBridgeAdapterCard({
  reference,
  proposals,
  browserBridgeStatus,
  prepareBrowserBridge,
  preparingBrowserBridge,
  startBrowserBridge,
  startingBrowserBridge,
  stopBrowserBridge,
  stoppingBrowserBridge,
  add,
  adding,
  validate,
  validating,
  approve,
  approving,
  activate,
  activating,
  retry,
  retrying,
  block,
  blocking,
  remove,
  removing,
  restore,
  restoring,
  edit,
  editing,
}: {
  reference?: { browserBridge?: { providerKey: string; origin: string; path: string; method: "POST"; authMode: "none"; setup: string; status: string } };
  proposals: any[];
  browserBridgeStatus?: { prepared: boolean; running: boolean; supervised?: boolean; health?: string; directory: string; origin: string; path: string; startOnRyzeStart: boolean };
  prepareBrowserBridge: () => void;
  preparingBrowserBridge: boolean;
  startBrowserBridge: () => void;
  startingBrowserBridge: boolean;
  stopBrowserBridge: () => void;
  stoppingBrowserBridge: boolean;
  add: () => void;
  adding: boolean;
  validate: (id: string) => void;
  validating: boolean;
  approve: (id: string) => void;
  approving: boolean;
  activate: (id: string) => void;
  activating: boolean;
  retry: (id: string) => void;
  retrying: boolean;
  block: (id: string) => void;
  blocking: boolean;
  remove: (id: string) => void;
  removing: boolean;
  restore: (id: string) => void;
  restoring: boolean;
  edit: (input: { id: string; proposal: any }) => void;
  editing: boolean;
}) {
  const [selectedId, setSelectedId] = useState("");
  const [draft, setDraft] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const selected = proposals.find(proposal => proposal.id === selectedId);
  const visibleProposals = proposals.filter(proposal => Boolean(proposal.archivedAt) === showArchived);
  const archivedCount = proposals.filter(proposal => Boolean(proposal.archivedAt)).length;
  useEffect(() => {
    setDraft(selected ? JSON.stringify(selected, null, 2) : "");
  }, [selectedId, selected]);
  const bridge = reference?.browserBridge;
  return (
    <CatalogAdapterReviewPanel>
    <section className="rounded-[1.5rem] border border-cyan-300/15 bg-cyan-300/[0.035] p-5 xl:col-span-2">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-cyan-100"><Network className="size-4 text-cyan-300" /> Governed adapter registry</div>
        <Badge className={proposals.some(proposal => proposal.status === "active") ? "border border-cyan-300/20 bg-cyan-300/10 text-cyan-200" : "border border-amber-300/20 bg-amber-300/10 text-amber-200"}>{proposals.some(proposal => proposal.status === "active") ? "callable active" : "proposal-only"}</Badge>
      </div>
      <p className="mt-3 text-xs leading-5 text-slate-400">Block disables a proposal but keeps it visible. Remove archives it from this view without deleting its SQLite audit history; archived proposals remain blocked and can be restored.</p>
      <div className="mt-4 rounded-xl border border-white/[0.07] bg-black/10 p-4">
        <div className="flex items-center justify-between gap-3"><span className="text-xs font-semibold text-slate-200">Ryze Browser Bridge</span><Badge className="border border-cyan-300/20 bg-cyan-300/10 text-cyan-200">fixed contract</Badge></div>
        <div className="mt-3 grid gap-2 text-[11px] text-slate-400 sm:grid-cols-2">
          <div>Origin: <code className="text-cyan-200">{bridge?.origin ?? "http://127.0.0.1:8000"}</code></div>
          <div>Path: <code className="text-cyan-200">{bridge?.path ?? "/browse"}</code></div>
          <div>Method: <code className="text-cyan-200">{bridge?.method ?? "POST"}</code></div>
          <div>Auth mode: <code className="text-cyan-200">{bridge?.authMode ?? "none"}</code></div>
        </div>
        <p className="mt-3 text-[11px] leading-5 text-slate-500">Use these dashboard controls to prepare and run the packaged, owner-reviewed bridge. No PowerShell command or manual file copy is required. Ryze sends no credentials to it and does not accept arbitrary URLs or generic HTTP destinations.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {!browserBridgeStatus?.prepared ? <Button onClick={prepareBrowserBridge} disabled={preparingBrowserBridge} className="bg-cyan-400/15 text-cyan-100 hover:bg-cyan-400/25">{preparingBrowserBridge ? "Preparing Python dependencies…" : "Prepare local Browser Bridge"}</Button> : null}
          {browserBridgeStatus?.prepared && !browserBridgeStatus.running ? <Button onClick={startBrowserBridge} disabled={startingBrowserBridge} className="bg-emerald-400/15 text-emerald-100 hover:bg-emerald-400/25">{startingBrowserBridge ? "Starting…" : "Start Browser Bridge"}</Button> : null}
          {browserBridgeStatus?.running ? <Button onClick={stopBrowserBridge} disabled={stoppingBrowserBridge} variant="outline" className="border-rose-300/20 text-rose-200 hover:bg-rose-300/10">{stoppingBrowserBridge ? "Stopping…" : "Stop Browser Bridge"}</Button> : null}
          <Button onClick={add} disabled={adding} variant="outline" className="border-cyan-300/20 text-cyan-100 hover:bg-cyan-300/10">{adding ? "Adding…" : "Add adapter proposal"}</Button>
        </div>
        <p className="mt-2 text-[10px] text-slate-500">Status: {browserBridgeStatus?.running ? "running (health confirmed)" : browserBridgeStatus?.prepared ? `prepared, not running (${browserBridgeStatus?.health ?? "unchecked"})` : "not prepared"}{browserBridgeStatus?.running && browserBridgeStatus?.supervised === false ? " — started outside this Ryze session; use Stop to end it" : ""}. After Ryze restarts, Browser Bridge is {browserBridgeStatus?.startOnRyzeStart ? "set to start automatically" : "set to stay off"} based on the last Start/Stop choice.</p>
      </div>
      <div className="mt-4 flex items-center justify-between gap-3">
        <p className="text-xs font-semibold text-slate-300">{showArchived ? "Archived proposals" : "Adapter proposals"}</p>
        <Button variant="outline" onClick={() => setShowArchived(value => !value)} className="border-white/10 text-xs text-slate-300 hover:bg-white/5">
          {showArchived ? "Show registry" : `Show removed (${archivedCount})`}
        </Button>
      </div>
      <div className="mt-2 space-y-2">
        {visibleProposals.map(proposal => <div key={proposal.id} className="rounded-xl border border-white/[0.07] bg-black/10 p-3">
          <div className="flex items-center justify-between gap-3">
            <div><p className="text-xs font-semibold text-slate-200">{proposal.boundary?.providerKey}</p><p className="mt-1 text-[11px] text-slate-500">{proposal.id} · {proposal.status}{proposal.archivedAt ? " · archived" : ""}</p></div>
            <div className="flex flex-wrap justify-end gap-2">
              {!proposal.archivedAt ? <>
                {["proposed", "isolated"].includes(proposal.status) ? <Button variant="outline" disabled={validating} onClick={() => validate(proposal.id)} className="border-cyan-300/20 text-xs text-cyan-100 hover:bg-cyan-300/10">{validating ? "Validating…" : "Static validate"}</Button> : null}
                {proposal.status === "validated" ? <Button disabled={approving} onClick={() => approve(proposal)} className="bg-emerald-400/15 text-xs text-emerald-100 hover:bg-emerald-400/25">{approving ? "Approving…" : "Approve owner action"}</Button> : null}
                {proposal.status === "approved" ? <Button disabled={activating} onClick={() => activate(proposal)} className="bg-cyan-400/15 text-xs text-cyan-100 hover:bg-cyan-400/25">{activating ? "Activating…" : "Activate live adapter"}</Button> : null}
                {proposal.status === "blocked" ? <Button variant="outline" disabled={retrying} onClick={() => retry(proposal.id)} className="border-amber-300/20 text-xs text-amber-100 hover:bg-amber-300/10">{retrying ? "Retrying…" : "Retry proposal"}</Button> : null}
                {proposal.status !== "blocked" ? <Button variant="outline" disabled={blocking} onClick={() => block(proposal.id)} className="border-amber-300/20 text-xs text-amber-100 hover:bg-amber-300/10">{blocking ? "Blocking…" : "Block"}</Button> : null}
                <Button variant="outline" disabled={removing} onClick={() => remove(proposal.id)} className="border-rose-300/20 text-xs text-rose-200 hover:bg-rose-300/10">{removing ? "Removing…" : "Remove"}</Button>
              </> : <Button variant="outline" disabled={restoring} onClick={() => restore(proposal.id)} className="border-cyan-300/20 text-xs text-cyan-100 hover:bg-cyan-300/10">{restoring ? "Restoring…" : "Restore"}</Button>}
            </div>
          </div>
          {proposal.archivedAt ? <p className="mt-2 text-[10px] text-slate-400">Archived from the registry view; this blocked SQLite audit record is retained.</p> : proposal.status === "approved" ? <p className="mt-2 text-[10px] text-emerald-200">Owner-approved. Activate to create the rollback checkpoint and expose the fixed Browser Bridge tool.</p> : proposal.status === "active" ? <p className="mt-2 text-[10px] text-cyan-200">Active callable tool: ryze_browser_bridge_browse. It sends only bounded HTTPS page requests through the fixed local bridge.</p> : proposal.status === "blocked" ? <p className="mt-2 text-[10px] text-amber-200">Blocked audit record retained. Retry creates a fresh proposal without deleting this history.</p> : null}
        </div>)}
        {!visibleProposals.length ? <p className="text-xs text-slate-500">{showArchived ? "No adapter proposals are archived." : "No adapter proposals have been added."}</p> : null}
      </div>
      {proposals.some(proposal => ["proposed", "isolated", "validated"].includes(proposal.status)) ? <div className="mt-4 rounded-xl border border-violet-300/15 bg-violet-300/[0.035] p-3"><label className="text-xs font-semibold text-violet-100">Edit a pre-approval proposal (JSON metadata only)</label><select value={selectedId} onChange={event => setSelectedId(event.target.value)} className="mt-2 h-9 w-full rounded-lg border border-white/10 bg-black/20 px-2 text-xs text-slate-100"><option value="">Select a proposal</option>{proposals.filter(proposal => ["proposed", "isolated", "validated"].includes(proposal.status)).map(proposal => <option key={proposal.id} value={proposal.id}>{proposal.boundary?.providerKey} · {proposal.status}</option>)}</select><Textarea value={draft} onChange={event => setDraft(event.target.value)} className="mt-2 min-h-36 border-white/10 bg-black/20 font-mono text-[11px] text-slate-100" placeholder="Select a proposal to edit its bounded metadata."/><Button disabled={!selectedId || editing} onClick={() => { try { edit({ id: selectedId, proposal: JSON.parse(draft) }); } catch { toast.error("The adapter JSON is invalid."); } }} className="mt-2 bg-violet-400/15 text-violet-100 hover:bg-violet-400/25">{editing ? "Saving…" : "Save versioned edit"}</Button></div> : null}
    </section>
    </CatalogAdapterReviewPanel>
  );
}

function SelfModificationApprovalCard() {
  const proposals = trpc.ryze.listSelfModificationProposals.useQuery(undefined, { refetchInterval: 5000 });
  const createApproval = trpc.ryze.createSelfModificationMasterApproval.useMutation();
  const consumeApproval = trpc.ryze.approveSelfModificationWithMaster.useMutation();
  const [busyId, setBusyId] = useState<string | null>(null);

  const approve = async (proposal: any) => {
    setBusyId(proposal.id);
    try {
      const approval = await createApproval.mutateAsync({
        proposalId: proposal.id,
        proposalHash: proposal.proposalHash,
        channel: "dashboard",
        deliveryTarget: proposal.proposal.deliveryTarget,
        ttlSeconds: 600,
      });
      await consumeApproval.mutateAsync({
        approvalId: approval.id,
        proposalId: proposal.id,
        proposalHash: proposal.proposalHash,
        goal: proposal.goal,
        channel: "dashboard",
        deliveryTarget: proposal.proposal.deliveryTarget,
      });
      await proposals.refetch();
      toast.success("Owner approval consumed. The five-second wake loop may now execute this bounded task.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "The governed approval was rejected.");
    } finally {
      setBusyId(null);
    }
  };

  const visible = proposals.data ?? [];
  return (
    <section className="rounded-[1.5rem] border border-violet-300/15 bg-violet-300/[0.035] p-5 xl:col-span-2">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-violet-100"><ShieldCheck className="size-4 text-violet-300" /> Governed self-modification approvals</div>
        <Badge className="border border-violet-300/20 bg-violet-300/10 text-violet-200">owner approval required</Badge>
      </div>
      <p className="mt-3 text-xs leading-5 text-slate-400">General approval workspace for bounded capabilities such as image generation. Use the single master code configured in Settings; every approval is still bound to one proposal, its exact hash, its goal, and its delivery target. This is separate from the Browser Bridge adapter registry.</p>
      <div className="mt-4 space-y-3">
        {visible.map((proposal: any) => {
          const tested = proposal.status === "tested";
          const terminal = ["delivered", "executed", "execution_failed", "delivery_failed", "rejected", "blocked", "rolled_back"].includes(proposal.status);
          return (
            <div key={proposal.id} className="rounded-xl border border-white/[0.07] bg-black/10 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold text-slate-200">{proposal.goal}</p>
                  <p className="mt-1 text-[11px] text-slate-500">{proposal.id} · {proposal.capabilityKey} · {proposal.status}</p>
                </div>
                <Badge className={tested ? "border border-amber-300/20 bg-amber-300/10 text-amber-200" : "border border-white/10 bg-white/5 text-slate-300"}>{proposal.status}</Badge>
              </div>
              <div className="mt-3 grid gap-2 text-[11px] text-slate-400 sm:grid-cols-2">
                <div>Proposal hash: <code className="break-all text-violet-200">{proposal.proposalHash}</code></div>
                <div>Delivery: <code className="text-violet-200">{proposal.proposal.deliveryTarget}</code></div>
                <div className="sm:col-span-2">Test evidence: <code className="break-all text-slate-300">{proposal.testEvidence ?? "—"}</code></div>
              </div>
              {proposal.proposal?.request?.prompt ? <p className="mt-3 rounded-lg border border-white/[0.06] bg-black/10 p-2 text-[11px] text-slate-300">Request: {proposal.proposal.request.prompt}</p> : null}
              {tested ? <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                <Button onClick={() => void approve(proposal)} disabled={busyId === proposal.id} className="bg-violet-400/15 text-violet-100 hover:bg-violet-400/25">
                  {busyId === proposal.id ? <Loader2 className="mr-2 size-4 animate-spin" /> : <ShieldCheck className="mr-2 size-4" />}
                  Approve with master code
                </Button>
              </div> : null}
              {!tested && !terminal ? <p className="mt-3 text-[11px] text-emerald-200">Owner approval has been consumed or this proposal is continuing through the governed wake workflow.</p> : null}
            </div>
          );
        })}
        {!visible.length ? <p className="text-xs text-slate-500">No governed self-modification proposals are currently recorded.</p> : null}
      </div>
    </section>
  );
}

function SettingsView({
  settings,
  setSettings,
  save,
  saving,
  exportData,
  exporting,
  localBuild,
  integrationStatus,
  telegramControl,
  telegramBridge,
  saveTelegramAccount,
  removeTelegramAccount,
  setTelegramAdmin,
  saveTelegramSubadmin,
  removeTelegramSubadmin,
  setTelegramPermanentCode,
  issueTelegramCode,
  telegramCode,
  configureTelegramBridge,
  startTelegramLogin,
  submitTelegramLoginCode,
  submitTelegramTwoStepPassword,
  startTelegramWorker,
  stopTelegramWorker,
  pauseTelegramWorker,
  resumeTelegramWorker,
  runBaseline,
  baselineRunning,
  baselineConsole,
  runStage1SelfTest,
  stage1SelfTestRunning,
  stage1Console,
  runStage2SelfTest,
  stage2SelfTestRunning,
  stage2Console,
  runProviderFaultSelfTest,
  providerFaultSelfTestRunning,
  providerFaultConsole,
  runPrivateBackup,
  privateBackupRunning,
  privateBackups,
  selectedPrivateBackup,
  setSelectedPrivateBackup,
  requestPrivateRestore,
  privateRestoreRunning,
  configureFreeLlmApi,
  configuringFreeLlmApi,
  profiles,
  saveProfile,
  savingProfile,
  selectProfile,
  deleteProfile,
  exportProfiles,
  importProfiles,
  adapterReference,
  adapterProposals,
  browserBridgeStatus,
  prepareBrowserBridge,
  preparingBrowserBridge,
  startBrowserBridge,
  startingBrowserBridge,
  stopBrowserBridge,
  stoppingBrowserBridge,
  addBrowserBridgeAdapter,
  addingBrowserBridgeAdapter,
  blockCatalogAdapterProposal,
  blockingCatalogAdapterProposal,
  removeCatalogAdapterProposal,
  removingCatalogAdapterProposal,
  restoreCatalogAdapterProposal,
  restoringCatalogAdapterProposal,
  validateCatalogAdapterProposal,
  validatingCatalogAdapterProposal,
  approveCatalogAdapterProposal,
  approvingCatalogAdapterProposal,
  activateBrowserBridgeCatalogAdapterProposal,
  activatingBrowserBridgeCatalogAdapterProposal,
  retryBlockedCatalogAdapterProposal,
  retryingBlockedCatalogAdapterProposal,
  editCatalogAdapterProposal,
  editingCatalogAdapterProposal,
}: {
  localBuild: boolean;
  integrationStatus?: {
    openCode: string;
    freeLlmApi: string;
    chatReady: boolean;
  };
  telegramControl?: any;
  telegramBridge?: any;
  saveTelegramAccount: (input: { label: string; phoneMasked: string; telegramUserId?: string; status?: "configured" | "authorized" | "paused" | "removed" }) => void;
  removeTelegramAccount: () => void;
  setTelegramAdmin: (telegramUserId: string) => void;
  saveTelegramSubadmin: (input: { telegramUserId: string; displayName: string; permission: "chat_only" | "assistant" | "operations" }) => void;
  removeTelegramSubadmin: (input: { telegramUserId: string }) => void;
  setTelegramPermanentCode: (code: string) => void;
  issueTelegramCode: () => void;
  telegramCode: { code: string; expiresAt: string } | null;
  configureTelegramBridge: (input: { apiId: string; apiHash: string; phone: string; workerId?: string }) => void;
  startTelegramLogin: () => void;
  submitTelegramLoginCode: (value: string) => void;
  submitTelegramTwoStepPassword: (value: string) => void;
  startTelegramWorker: () => void;
  stopTelegramWorker: () => void;
  pauseTelegramWorker: () => void;
  resumeTelegramWorker: () => void;
  settings: {
    provider: "local-demo" | "ollama-ready" | "external-disabled";
    ryzeModel: string;
    nerdModel: string;
    demoMode: boolean;
    selfModificationApprovalCode: string;
  };
  setSettings: (settings: {
    provider: "local-demo" | "ollama-ready" | "external-disabled";
    ryzeModel: string;
    nerdModel: string;
    demoMode: boolean;
    selfModificationApprovalCode: string;
  }) => void;
  save: () => void;
  saving: boolean;
  exportData: () => void;
  exporting: boolean;
  runBaseline: () => void;
  baselineRunning: boolean;
  baselineConsole: string;
  runStage1SelfTest: () => void;
  stage1SelfTestRunning: boolean;
  stage1Console: string;
  runStage2SelfTest: () => void;
  stage2SelfTestRunning: boolean;
  stage2Console: string;
  runProviderFaultSelfTest: () => void;
  providerFaultSelfTestRunning: boolean;
  providerFaultConsole: string;
  runPrivateBackup: () => void;
  privateBackupRunning: boolean;
  privateBackups: { name: string; backupPath: string; modifiedAt: string; kind: string }[];
  selectedPrivateBackup: string;
  setSelectedPrivateBackup: (value: string) => void;
  requestPrivateRestore: () => void;
  privateRestoreRunning: boolean;
  configureFreeLlmApi: (input: { baseUrl: string; apiKey: string }) => void;
  configuringFreeLlmApi: boolean;
  profiles: Array<{ id: string; label: string; baseUrl: string; apiKeyMask: string; selected: boolean }>;
  saveProfile: (input: { label: string; baseUrl: string; apiKey: string; selected: boolean }) => void;
  savingProfile: boolean;
  selectProfile: (id: string) => void;
  deleteProfile: (id: string) => void;
  exportProfiles: (passphrase: string) => Promise<void>;
  importProfiles: (input: { serialized: string; passphrase: string }) => void;
  adapterReference?: any;
  adapterProposals: any[];
  browserBridgeStatus?: { prepared: boolean; running: boolean; supervised?: boolean; health?: string; directory: string; origin: string; path: string; startOnRyzeStart: boolean };
  prepareBrowserBridge: () => void;
  preparingBrowserBridge: boolean;
  startBrowserBridge: () => void;
  startingBrowserBridge: boolean;
  stopBrowserBridge: () => void;
  stoppingBrowserBridge: boolean;
  addBrowserBridgeAdapter: () => void;
  addingBrowserBridgeAdapter: boolean;
  blockCatalogAdapterProposal: (id: string) => void;
  blockingCatalogAdapterProposal: boolean;
  removeCatalogAdapterProposal: (id: string) => void;
  removingCatalogAdapterProposal: boolean;
  restoreCatalogAdapterProposal: (id: string) => void;
  restoringCatalogAdapterProposal: boolean;
  validateCatalogAdapterProposal: (id: string) => void;
  validatingCatalogAdapterProposal: boolean;
  approveCatalogAdapterProposal: (proposal: any) => void;
  approvingCatalogAdapterProposal: boolean;
  activateBrowserBridgeCatalogAdapterProposal: (proposal: any) => void;
  activatingBrowserBridgeCatalogAdapterProposal: boolean;
  retryBlockedCatalogAdapterProposal: (id: string) => void;
  retryingBlockedCatalogAdapterProposal: boolean;
  editCatalogAdapterProposal: (input: { id: string; proposal: any }) => void;
  editingCatalogAdapterProposal: boolean;
}) {
  return (
    <div className="mx-auto max-w-7xl">
      <PageHeading
        eyebrow="Server-side controls"
        title="Sandbox settings"
        copy={
          localBuild
            ? "Configure the local OpenCode + FreeLLMAPI chat integration and review data/backup locations. API keys are entered on this computer and are never shown in this dashboard."
            : "This hosted test environment persists safe display settings only. Credentials, shell access, external LLM, email, and Telegram channels are intentionally not available here."
        }
      />
      <div className="grid min-w-0 gap-5 xl:grid-cols-2">
        <section className="ryze-glass min-w-0 rounded-[1.5rem] p-5 sm:p-6 xl:col-span-2">
          <div className="grid gap-5 sm:grid-cols-2">
            <label className="space-y-2">
              <span className="text-xs font-semibold text-slate-300">
                Sandbox provider profile
              </span>
              <select
                value={settings.provider}
                onChange={event =>
                  setSettings({
                    ...settings,
                    provider: event.target.value as typeof settings.provider,
                  })
                }
                className="flex h-10 w-full rounded-xl border border-white/10 bg-black/20 px-3 text-sm text-slate-100 outline-none focus:border-cyan-300/40"
              >
                <option value="local-demo">Local safe demo</option>
                <option value="ollama-ready">Ollama-ready profile</option>
                <option value="external-disabled">
                  External providers disabled
                </option>
              </select>
            </label>
            <div className="rounded-xl border border-white/[0.07] bg-black/10 px-4 py-3">
              <div className="text-xs font-semibold text-slate-200">
                Demo engine
              </div>
              <div className="mt-2 flex items-center justify-between">
                <span className="text-xs text-slate-500">
                  Allowlisted workflows only
                </span>
                <Switch
                  checked={settings.demoMode}
                  onCheckedChange={demoMode =>
                    setSettings({ ...settings, demoMode })
                  }
                />
              </div>
            </div>
            <label className="space-y-2">
              <span className="text-xs font-semibold text-slate-300">
                Ryze display model
              </span>
              <Input
                value={settings.ryzeModel}
                onChange={event =>
                  setSettings({ ...settings, ryzeModel: event.target.value })
                }
                className="border-white/10 bg-black/20 text-slate-100"
              />
            </label>
            <label className="space-y-2">
              <span className="text-xs font-semibold text-slate-300">
                Nerd display model
              </span>
              <Input
                value={settings.nerdModel}
                onChange={event =>
                  setSettings({ ...settings, nerdModel: event.target.value })
                }
                className="border-white/10 bg-black/20 text-slate-100"
              />
            </label>
            {localBuild ? <label className="space-y-2 sm:col-span-2">
              <span className="text-xs font-semibold text-slate-300">Master governed-approval code</span>
              <Input
                type="password"
                value={settings.selfModificationApprovalCode ?? ""}
                onChange={event => setSettings({ ...settings, selfModificationApprovalCode: event.target.value })}
                placeholder="Set once (8-128 printable characters); leave blank to keep the current code"
                className="border-white/10 bg-black/20 text-slate-100"
              />
              <p className="text-[11px] leading-5 text-slate-500">Stored only as a hash. The same owner-only code authorizes governed proposals, while each approval remains bound to its exact proposal hash, goal, and delivery target.</p>
            </label> : null}
          </div>
          <div className="mt-6 flex justify-end">
            <Button
              onClick={save}
              disabled={saving}
              className="rounded-xl bg-gradient-to-r from-cyan-400 to-blue-500 text-white hover:brightness-110"
            >
              {saving ? (
                <Loader2 className="mr-2 size-4 animate-spin" />
              ) : (
                <Settings2 className="mr-2 size-4" />
              )}
              Save safe settings
            </Button>
          </div>
        </section>
        <aside className="contents">
          {localBuild ? (
            <IntegrationSettingsCard
              status={integrationStatus}
              configure={configureFreeLlmApi}
              saving={configuringFreeLlmApi}
              profiles={profiles}
              saveProfile={saveProfile}
              savingProfile={savingProfile}
              selectProfile={selectProfile}
              deleteProfile={deleteProfile}
              exportProfiles={exportProfiles}
              importProfiles={importProfiles}
            />
          ) : null}
          {localBuild ? (
            <SelfModificationApprovalCard />
          ) : null}
          {localBuild ? (
            <BrowserBridgeAdapterCard
              reference={adapterReference}
              proposals={adapterProposals}
              browserBridgeStatus={browserBridgeStatus}
              prepareBrowserBridge={prepareBrowserBridge}
              preparingBrowserBridge={preparingBrowserBridge}
              startBrowserBridge={startBrowserBridge}
              startingBrowserBridge={startingBrowserBridge}
              stopBrowserBridge={stopBrowserBridge}
              stoppingBrowserBridge={stoppingBrowserBridge}
              add={addBrowserBridgeAdapter}
              adding={addingBrowserBridgeAdapter}
              validate={validateCatalogAdapterProposal}
              validating={validatingCatalogAdapterProposal}
              approve={approveCatalogAdapterProposal}
              approving={approvingCatalogAdapterProposal}
              activate={activateBrowserBridgeCatalogAdapterProposal}
              activating={activatingBrowserBridgeCatalogAdapterProposal}
              retry={retryBlockedCatalogAdapterProposal}
              retrying={retryingBlockedCatalogAdapterProposal}
              block={blockCatalogAdapterProposal}
              blocking={blockingCatalogAdapterProposal}
              remove={removeCatalogAdapterProposal}
              removing={removingCatalogAdapterProposal}
              restore={restoreCatalogAdapterProposal}
              restoring={restoringCatalogAdapterProposal}
              edit={editCatalogAdapterProposal}
              editing={editingCatalogAdapterProposal}
            />
          ) : null}
          {localBuild ? (
            <TelegramSettingsCard
              control={telegramControl}
              bridge={telegramBridge}
              saveAccount={saveTelegramAccount}
              removeAccount={removeTelegramAccount}
              setAdmin={setTelegramAdmin}
              saveSubadmin={saveTelegramSubadmin}
              removeSubadmin={removeTelegramSubadmin}
              setPermanentCode={setTelegramPermanentCode}
              issueCode={issueTelegramCode}
              telegramCode={telegramCode}
              configureBridge={configureTelegramBridge}
              startLogin={startTelegramLogin}
              submitLoginCode={submitTelegramLoginCode}
              submitTwoStepPassword={submitTelegramTwoStepPassword}
              startWorker={startTelegramWorker}
              stopWorker={stopTelegramWorker}
              pauseWorker={pauseTelegramWorker}
              resumeWorker={resumeTelegramWorker}
            />
          ) : null}
          <section className="rounded-[1.5rem] border border-rose-300/10 bg-rose-300/[0.035] p-5">
            <div className="flex items-center gap-2 text-sm font-semibold text-rose-200">
              <KeyRound className="size-4" />
              External channels locked
            </div>
            <ul className="mt-4 space-y-3 text-xs text-slate-400">
              <li className="flex items-center gap-2">
                <LockKeyhole className="size-3.5 text-rose-300" /> External LLM
                actions disabled
              </li>
              <li className="flex items-center gap-2">
                <LockKeyhole className="size-3.5 text-rose-300" /> Email
                delivery disabled
              </li>
              <li className="flex items-center gap-2">
                <LockKeyhole className="size-3.5 text-rose-300" /> Telegram
                broadcasts and proactive messages disabled
              </li>
              <li className="flex items-center gap-2">
                <LockKeyhole className="size-3.5 text-rose-300" /> Arbitrary
                shell unavailable
              </li>
            </ul>
          </section>
          <section className="rounded-[1.5rem] border border-emerald-300/15 bg-emerald-300/[0.04] p-5">
            <div className="flex items-center gap-2 text-sm font-semibold text-emerald-100">
              <ClipboardCheck className="size-4 text-emerald-300" /> target
              Windows computer baseline
            </div>
            <p className="mt-3 text-xs leading-5 text-slate-400">
              One safe button creates a private backup, rehearses a restore
              without replacing live data, creates test database/log/file
              records, and checks Windows permissions. No manual PowerShell
              steps.
            </p>
            <Button
              onClick={runBaseline}
              disabled={!localBuild || baselineRunning}
              className="mt-4 w-full rounded-xl bg-emerald-400/15 text-emerald-100 hover:bg-emerald-400/25"
            >
              {baselineRunning ? (
                <Loader2 className="mr-2 size-4 animate-spin" />
              ) : (
                <ClipboardCheck className="mr-2 size-4" />
              )}
              {baselineRunning ? "Running checks…" : "Run operational baseline"}
            </Button>
            {!localBuild ? (
              <p className="mt-2 text-[11px] text-amber-300">
                Available on the installed local Windows build.
              </p>
            ) : null}
            <div className="mt-5 border-t border-white/[0.08] pt-4">
              <p className="text-xs leading-5 text-slate-400">
                Need only a recovery copy? Create a protected backup without running the test records or restore rehearsal.
              </p>
              <Button
                variant="outline"
                onClick={runPrivateBackup}
                disabled={!localBuild || privateBackupRunning || privateRestoreRunning || baselineRunning}
                className="mt-3 w-full rounded-xl border-emerald-300/20 bg-emerald-300/[0.04] text-emerald-100 hover:bg-emerald-300/[0.12]"
              >
                {privateBackupRunning ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Download className="mr-2 size-4" />}
                {privateBackupRunning ? "Creating backup…" : "Create private backup"}
              </Button>
              <div className="mt-4 border-t border-white/[0.08] pt-4">
                <p className="text-xs font-semibold text-slate-200">Restore an existing backup</p>
                <p className="mt-2 text-[11px] leading-5 text-slate-500">Ryze queues the restore and applies it only when you next start the app. Current database, files, configuration, and Telegram session are preserved first in a protected <code>Ryze-pre-restore-*</code> folder. The Telegram virtual environment is not replaced.</p>
                <select value={selectedPrivateBackup} onChange={event => setSelectedPrivateBackup(event.target.value)} disabled={!localBuild || privateBackupRunning || privateRestoreRunning || baselineRunning} className="mt-3 flex h-10 w-full rounded-xl border border-white/10 bg-black/20 px-3 text-xs text-slate-100 outline-none focus:border-cyan-300/40">
                  <option value="">Select a backup…</option>
                  {privateBackups.map(backup => <option key={backup.backupPath} value={backup.backupPath}>{backup.name} · {formatDate(backup.modifiedAt)}</option>)}
                </select>
                <Button variant="outline" onClick={requestPrivateRestore} disabled={!localBuild || !selectedPrivateBackup || privateBackupRunning || privateRestoreRunning || baselineRunning} className="mt-3 w-full rounded-xl border-amber-300/20 bg-amber-300/[0.04] text-amber-100 hover:bg-amber-300/[0.12]">
                  {privateRestoreRunning ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Download className="mr-2 size-4" />}
                  {privateRestoreRunning ? "Queueing restore…" : "Restore selected backup"}
                </Button>
                {!privateBackups.length ? <p className="mt-2 text-[11px] text-slate-500">No protected Ryze backups were found under Documents\RyzeFramework-backups.</p> : null}
              </div>
            </div>
          </section>
          <section className="rounded-[1.5rem] border border-violet-300/15 bg-violet-300/[0.04] p-5">
            <div className="flex items-center gap-2 text-sm font-semibold text-violet-100">
              <ShieldCheck className="size-4 text-violet-300" /> Stage 1 acceptance self-test
            </div>
            <p className="mt-3 text-xs leading-5 text-slate-400">
              Runs safe local checks for runtime configuration, the server-side action boundary, worker prerequisites, file limits, and integration status. It never sends a Telegram message, enters a login code, or exposes secrets. Results marked NOT_RUN require the real target-Windows test.
            </p>
            <Button
              onClick={runStage1SelfTest}
              disabled={!localBuild || stage1SelfTestRunning}
              className="mt-4 w-full rounded-xl bg-violet-400/15 text-violet-100 hover:bg-violet-400/25"
            >
              {stage1SelfTestRunning ? <Loader2 className="mr-2 size-4 animate-spin" /> : <ShieldCheck className="mr-2 size-4" />}
              {stage1SelfTestRunning ? "Running self-test…" : "Run Stage 1 self-test"}
            </Button>
            {stage1Console ? (
              <div className="mt-5 border-t border-white/[0.08] pt-4">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-xs font-semibold text-slate-200">Acceptance report</p>
                  <Button
                    variant="outline"
                    onClick={() => { void navigator.clipboard.writeText(stage1Console); toast.success("Stage 1 report copied to clipboard."); }}
                    className="h-8 rounded-lg border-white/10 px-2 text-xs text-slate-200"
                  >
                    <Copy className="mr-1.5 size-3.5" /> Copy
                  </Button>
                </div>
                <pre className="mt-3 max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-white/[0.06] bg-[#05070d] p-3 text-[11px] leading-5 text-slate-400">{stage1Console}</pre>
                <p className="mt-2 text-[11px] text-slate-500">Copy this report here for review. It intentionally excludes secrets and Telegram message contents.</p>
              </div>
            ) : null}
          </section>
          <section className="rounded-[1.5rem] border border-cyan-300/15 bg-cyan-300/[0.04] p-5">
            <div className="flex items-center gap-2 text-sm font-semibold text-cyan-100">
              <ClipboardCheck className="size-4 text-cyan-300" /> Stage 2 acceptance preflight
            </div>
            <p className="mt-3 text-xs leading-5 text-slate-400">
              Runs focused memory, identity, governance, owner-scope, and export tests using synthetic fixtures in a temporary folder. It does not read or change your Ryze database, files, credentials, Telegram session, or backups. Windows restart, ACL, and real backup/restore checks remain separate.
            </p>
            <Button
              onClick={runStage2SelfTest}
              disabled={!localBuild || stage2SelfTestRunning}
              className="mt-4 w-full rounded-xl bg-cyan-400/15 text-cyan-100 hover:bg-cyan-400/25"
            >
              {stage2SelfTestRunning ? <Loader2 className="mr-2 size-4 animate-spin" /> : <ClipboardCheck className="mr-2 size-4" />}
              {stage2SelfTestRunning ? "Running isolated tests…" : "Run Stage 2 preflight"}
            </Button>
            {stage2Console ? (
              <div className="mt-5 border-t border-white/[0.08] pt-4">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-xs font-semibold text-slate-200">Stage 2 test log</p>
                  <Button
                    variant="outline"
                    onClick={() => { void navigator.clipboard.writeText(stage2Console); toast.success("Stage 2 test log copied to clipboard."); }}
                    className="h-8 rounded-lg border-white/10 px-2 text-xs text-slate-200"
                  >
                    <Copy className="mr-1.5 size-3.5" /> Copy
                  </Button>
                </div>
                <pre className="mt-3 max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-white/[0.06] bg-[#05070d] p-3 text-[11px] leading-5 text-slate-400">{stage2Console}</pre>
                <p className="mt-2 text-[11px] text-slate-500">Copy the full log and paste it into your review conversation. It is designed to omit secrets and private user content.</p>
              </div>
            ) : null}
          </section>
          <section className="rounded-[1.5rem] border border-cyan-300/15 bg-cyan-300/[0.04] p-5">
            <div className="flex items-center gap-2 text-sm font-semibold text-cyan-100">
              <Network className="size-4 text-cyan-300" /> Provider fault self-test
            </div>
            <p className="mt-3 text-xs leading-5 text-slate-400">
              Simulates timeout, rate limit, refusal, and malformed responses locally. It never contacts FreeLLMAPI, reads secrets, changes configuration, or sends Telegram messages.
            </p>
            <Button onClick={runProviderFaultSelfTest} disabled={!localBuild || providerFaultSelfTestRunning} className="mt-4 w-full rounded-xl bg-cyan-400/15 text-cyan-100 hover:bg-cyan-400/25">
              {providerFaultSelfTestRunning ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Network className="mr-2 size-4" />}
              {providerFaultSelfTestRunning ? "Running simulation…" : "Run provider fault self-test"}
            </Button>
            {providerFaultConsole ? <div className="mt-5 border-t border-white/[0.08] pt-4">
              <div className="flex items-center justify-between gap-3"><p className="text-xs font-semibold text-slate-200">Provider fault report</p><Button variant="outline" onClick={() => { void navigator.clipboard.writeText(providerFaultConsole); toast.success("Provider fault report copied to clipboard."); }} className="h-8 rounded-lg border-white/10 px-2 text-xs text-slate-200"><Copy className="mr-1.5 size-3.5" /> Copy</Button></div>
              <pre className="mt-3 max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-white/[0.06] bg-[#05070d] p-3 text-[11px] leading-5 text-slate-400">{providerFaultConsole}</pre>
            </div> : null}
          </section>
          {baselineConsole ? (
            <section className="rounded-[1.5rem] border border-white/[0.08] bg-black/30 p-5">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                  <TerminalSquare className="size-4 text-cyan-300" /> Diagnostic
                  console
                </div>
                <Button
                  variant="outline"
                  onClick={() => {
                    void navigator.clipboard.writeText(baselineConsole);
                    toast.success("Diagnostics copied to clipboard.");
                  }}
                  className="h-8 rounded-lg border-white/10 px-2 text-xs text-slate-200"
                >
                  <Copy className="mr-1.5 size-3.5" />
                  Copy
                </Button>
              </div>
              <pre className="mt-3 max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-white/[0.06] bg-[#05070d] p-3 text-[11px] leading-5 text-slate-400">
                {baselineConsole}
              </pre>
              <p className="mt-2 text-[11px] text-slate-500">
                Copy this console and send it here if any check is marked FAIL.
              </p>
            </section>
          ) : null}
          <section className="rounded-[1.5rem] border border-cyan-300/10 bg-cyan-300/[0.04] p-5">
            <div className="flex items-center gap-2 text-sm font-semibold text-cyan-100">
              <Network className="size-4 text-cyan-300" /> Computer migration
            </div>
            <p className="mt-3 text-xs leading-5 text-slate-400">
              Export all database-backed sessions, tasks, logs, memory, skills,
              settings, and a file manifest. Reconfigure secrets locally after
              migration.
            </p>
            <Button
              variant="outline"
              onClick={exportData}
              disabled={exporting}
              className="mt-4 w-full rounded-xl border-cyan-300/20 bg-cyan-300/[0.05] text-cyan-100 hover:bg-cyan-300/[0.12]"
            >
              {exporting ? (
                <Loader2 className="mr-2 size-4 animate-spin" />
              ) : (
                <Download className="mr-2 size-4" />
              )}
              Export portable JSON
            </Button>
          </section>
        </aside>
      </div>
    </div>
  );
}

function PageHeading({
  eyebrow,
  title,
  copy,
}: {
  eyebrow: string;
  title: string;
  copy: string;
}) {
  return (
    <section className="mb-7">
      <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-cyan-300">
        {eyebrow}
      </p>
      <h1 className="mt-3 text-4xl font-semibold tracking-[-0.045em] text-white sm:text-5xl">
        {title}
      </h1>
      <p className="mt-3 max-w-3xl text-sm leading-6 text-slate-400">{copy}</p>
    </section>
  );
}
