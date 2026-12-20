import { buildCapabilityInventory, toCapabilitySnapshot, type CapabilityEntry, type CapabilityInventory, type CapabilityInventoryDependencies, type CapabilitySnapshot } from "./capabilityInventory";
import { diffCapabilitySnapshots, recordCapabilitySnapshot, type CapabilityChangeSet } from "./capabilitySnapshot";
import type { CapabilityIntent } from "./capabilityIntent";

export type CapabilityReport = {
  inventory: CapabilityInventory;
  snapshot: CapabilitySnapshot;
  changes: CapabilityChangeSet;
};

export type CapabilityReportDependencies = CapabilityInventoryDependencies;

const MAX_ANSWER_CHARS = 3800;

export async function buildCapabilityReport(userId: number, dependencies: CapabilityReportDependencies = {}, options: { persist?: boolean } = {}): Promise<CapabilityReport> {
  const inventory = await buildCapabilityInventory(userId, dependencies);
  if (options.persist === false) {
    const snapshot = toCapabilitySnapshot(inventory);
    return { inventory, snapshot, changes: diffCapabilitySnapshots(null, snapshot) };
  }
  const { snapshot, previous } = await recordCapabilitySnapshot(userId, inventory);
  return { inventory, snapshot, changes: diffCapabilitySnapshots(previous, snapshot) };
}

/** Report without persisting a snapshot (used where durable storage is unavailable). */
export function inspectCapabilityReportWithoutPersistence(userId: number, dependencies: CapabilityReportDependencies = {}) {
  return buildCapabilityReport(userId, dependencies, { persist: false });
}

function shortId(id: string) {
  return id.replace(/^tool\./, "").replace(/^skill\./, "skill ").replace(/^adapter\./, "adapter ").replace(/^ai\./, "").replace(/^opencode\./, "OpenCode ").replace(/^governed\./, "").replace(/^accounts\./, "account ").replace(/\./g, " ").replace(/_/g, " ").replace(/\bryze /, "");
}

function humanTime(iso: string) {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return iso;
  return date.toISOString().replace("T", " ").replace(/:\d\d(?:\.\d+)?Z$/, " UTC");
}

function revisionLabel(revision: string | null) {
  if (!revision) return "unknown (no installed revision marker)";
  return revision.length >= 12 ? revision.slice(0, 12) : revision;
}

function groupEntries(entries: CapabilityEntry[], disposition: CapabilityEntry["disposition"]) {
  return entries.filter(entry => entry.disposition === disposition);
}

function toolLine(entries: CapabilityEntry[]) {
  const tools = entries.filter(entry => entry.id.startsWith("tool.")).map(entry => shortId(entry.id));
  return tools.length ? tools.join(", ") : "";
}

function bulletLines(entries: CapabilityEntry[], budget: number, includeDetail = true): string[] {
  const lines: string[] = [];
  let used = 0;
  const others: string[] = [];
  for (const entry of entries) {
    if (entry.id.startsWith("tool.")) { others.push(shortId(entry.id)); continue; }
    const detail = includeDetail && entry.detail ? ` — ${entry.detail}` : "";
    const line = `• ${entry.label}${detail}`;
    if (used + line.length > budget) break;
    used += line.length;
    lines.push(line);
  }
  if (others.length) {
    const line = `• Ryze tools: ${others.join(", ")}`;
    if (used + line.length <= budget) lines.push(line);
  }
  return lines;
}

function browserCapabilityNote(inventory: CapabilityInventory) {
  const browserUse = inventory.entries.find(entry => entry.id === "browser.browser_use_mcp");
  return browserUse?.disposition === "available_now"
    ? "Browser Use's native MCP tools are Ryze's sole browser route. Its browser_exec tool runs Python in the Browser Use process and can access that process's environment and files; this is not isolated by Ryze."
    : "Browser Use's native MCP tools are Ryze's sole browser route. Run Setup-BrowserUse.cmd and restart Ryze to expose them. Its browser_exec tool runs Python in the Browser Use process and can access that process's environment and files; this is not isolated by Ryze.";
}

function relevantEntries(inventory: CapabilityInventory, intent: CapabilityIntent): { entries: CapabilityEntry[]; note: string | null } {
  const all = inventory.entries;
  switch (intent.topic) {
    case "browser":
      return { entries: all.filter(entry => entry.id.startsWith("browser.")), note: browserCapabilityNote(inventory) };
    case "files":
      return { entries: all.filter(entry => entry.id.startsWith("files.") || entry.id === "tool.ryze_list_files" || entry.id === "tool.ryze_generate_note" || entry.id === "opencode.native_workspace_tools"), note: "Ryze can list files you sent, save bounded generated files, and edit files only inside owner-approved governed workspaces. It has no general access to your disk." };
    case "accounts":
      return { entries: all.filter(entry => entry.id.startsWith("accounts.") || entry.id === "telegram.messaging" || entry.id === "memory.retrieval"), note: "No personal cloud account (Google, email, GitHub, social) is connected in this build, so Ryze cannot read or act on them yet." };
    case "skills":
      return { entries: all.filter(entry => entry.id.startsWith("skill") || entry.id === "opencode.native_workspace_tools"), note: null };
    case "tools":
      return { entries: all.filter(entry => entry.id.startsWith("tool.") || entry.id === "opencode.native_workspace_tools" || entry.id === "opencode.native_chat_shell" || entry.id === "self-awareness.inspection"), note: null };
    case "approval":
      return { entries: all.filter(entry => entry.disposition === "available_now" && !entry.requiresOwnerAction), note: "Anything that publishes, sends, deletes, purchases, changes permissions, or reaches a new provider needs its own exact owner approval." };
    case "missing": {
      const subject = intent.subject?.toLowerCase();
      const matches = subject ? all.filter(entry => `${entry.id} ${entry.label} ${entry.description}`.toLowerCase().includes(subject.split(" ")[0]!)) : [];
      if (matches.length) return { entries: matches, note: null };
      return { entries: all.filter(entry => entry.disposition === "unavailable" || entry.disposition === "available_after_setup"), note: null };
    }
    case "changes":
    case "upgrades":
      return { entries: all, note: null };
    default:
      return { entries: all, note: browserCapabilityNote(inventory) };
  }
}

function describeChanges(changes: CapabilityChangeSet): string[] {
  if (!changes.hasBaseline) {
    return ["No verified comparison baseline exists yet: this is the first capability snapshot recorded on this installation, so I cannot honestly report changes since a previous session."];
  }
  const lines: string[] = [];
  const previous = changes.runtime.previous;
  if (changes.runtime.versionChanged) lines.push(`Version changed: ${previous?.ryzeVersion} → ${changes.runtime.current.ryzeVersion}.`);
  if (changes.runtime.revisionChanged) lines.push(`Source revision changed: ${revisionLabel(previous?.sourceRevision ?? null)} → ${revisionLabel(changes.runtime.current.sourceRevision)}.`);
  if (changes.runtime.buildChanged && !changes.runtime.revisionChanged) lines.push(`Build identifier changed: ${previous?.buildId} → ${changes.runtime.current.buildId}.`);
  if (changes.runtime.configChanged) lines.push("Active configuration changed (non-secret settings digest differs).");
  if (changes.runtime.openCodeProfileChanged) lines.push("The OpenCode agent profile or exposed tool set changed.");
  if (changes.added.length) lines.push(`New capabilities: ${changes.added.map(item => shortId(item.id)).join(", ")}.`);
  if (changes.removed.length) lines.push(`Removed capabilities: ${changes.removed.map(item => shortId(item.id)).join(", ")}.`);
  if (changes.changed.length) lines.push(`Status changes: ${changes.changed.map(item => `${shortId(item.id)} ${item.from.replace(/_/g, " ")} → ${item.to.replace(/_/g, " ")}`).join("; ")}.`);
  if (!changes.added.length && !changes.removed.length && !changes.changed.length && !changes.runtime.versionChanged && !changes.runtime.revisionChanged) {
    lines.push("No version, revision, or capability changes were detected against the previous session's snapshot.");
  }
  return lines;
}

export function composeCapabilityAnswer(report: CapabilityReport, intent: CapabilityIntent): string {
  const { inventory, changes } = report;
  const identity = inventory.identity;
  const header = `Capability check — Ryze ${identity.ryzeVersion}, revision ${revisionLabel(identity.sourceRevision)}, running since ${humanTime(identity.applicationStartedAt)}. OpenCode agent profile exposes ${identity.openCodeExposedTools.length} Ryze and configured MCP tool(s).`;
  const lines: string[] = [header];

  if (intent.topic === "changes" || intent.topic === "upgrades") {
    lines.push("", "Changes since the previous session:", ...describeChanges(changes).map(line => `• ${line}`));
    const available = groupEntries(inventory.entries, "available_now").filter(entry => !entry.id.startsWith("tool."));
    lines.push("", "Capabilities available now:", ...bulletLines(available, 1100, false).slice(0, 8));
    lines.push("", browserCapabilityNote(inventory));
    return clamp(lines.join("\n"));
  }

  const { entries, note } = relevantEntries(inventory, intent);
  const now = groupEntries(entries, "available_now");
  const setup = groupEntries(entries, "available_after_setup");
  const pending = groupEntries(entries, "pending_approval");
  const unavailable = groupEntries(entries, "unavailable");
  const unknown = groupEntries(entries, "unknown");

  if (intent.topic === "missing" && intent.subject) {
    const subject = intent.subject;
    if (now.length) lines.push("", `${capitalize(subject)}: available now.`);
    else if (setup.length) lines.push("", `${capitalize(subject)}: not available yet — it needs setup.`);
    else if (pending.length) lines.push("", `${capitalize(subject)}: awaiting owner approval.`);
    else lines.push("", `${capitalize(subject)}: unavailable.`);
  }

  if (now.length) { lines.push("", `Available now (${now.length}):`, ...bulletLines(now, 900)); }
  if (setup.length) { lines.push("", `Available after setup — owner action needed (${setup.length}):`, ...bulletLines(setup, 800)); }
  if (pending.length) { lines.push("", `Pending approval (${pending.length}):`, ...bulletLines(pending, 500)); }
  if (unavailable.length) { lines.push("", `Unavailable (${unavailable.length}):`, ...bulletLines(unavailable, 500)); }
  if (unknown.length) { lines.push("", `Not yet checked (${unknown.length}):`, ...bulletLines(unknown, 300)); }

  if (intent.topic === "general" || intent.topic === "tools") {
    lines.push("", "Changes since the previous session:", ...describeChanges(changes).map(line => `• ${line}`));
  }
  if (note) lines.push("", note);
  return clamp(lines.join("\n"));
}

function capitalize(value: string) { return value.charAt(0).toUpperCase() + value.slice(1); }

function clamp(text: string) {
  if (text.length <= MAX_ANSWER_CHARS) return text;
  return `${text.slice(0, MAX_ANSWER_CHARS - 40).trimEnd()}\n…(report truncated to stay within message limits)`;
}

export async function answerCapabilityQuestion(userId: number, intent: CapabilityIntent, dependencies: CapabilityReportDependencies = {}) {
  const report = await buildCapabilityReport(userId, dependencies);
  return { answer: composeCapabilityAnswer(report, intent), report };
}
