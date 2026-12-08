import { listSkillRegistryEvents, listSkillRegistryRevisions } from "./db";
import { browseSkillCatalog, getSkillCatalogEntry, type SkillCatalogSource } from "./skillCatalog";
import { disableSkillTreeEntry, rollbackSkillTreeEntry } from "./skillCatalogGovernance";
import { ownerAuthorization } from "./ownerAuthorization";

const USAGE = [
  "Catalog: /catalog_ECC [category page] | /catalog_ECC search <words>",
  "Public APIs: /catalog_Public [category page] | /catalog_Public search <words>",
  "Detail: /catalog_item <item-id>",
  "Skills: /skill_tree | /skill_tree inspect <skill-id> | /skill_tree history <skill-id>",
  "Owner controls: /skill_tree rollback <skill-id> to <revision> | /skill_tree disable <skill-id>",
  "New-skill review, approval and activation are dashboard-only.",
].join("\n");

function clip(value: string, max = 260) {
  const clean = value.replace(/[\r\n]+/g, " ").trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1)}…`;
}

function parseCommand(text: string) {
  const match = text.trim().match(/^\/(catalog_ecc|catalog_public|catalog_item|skill_tree)(?:@\w+)?(?:\s+(.*))?$/i);
  if (!match) return null;
  return { command: match[1].toLowerCase(), args: (match[2] ?? "").trim() };
}

function parseCatalogArgs(args: string) {
  if (!args) return { page: 1 };
  const search = args.match(/^search\s+(.+)$/i);
  if (search) return { search: search[1].trim(), page: 1 };
  const bits = args.split(/\s+/);
  const page = /^\d+$/.test(bits.at(-1) ?? "") ? Number(bits.pop()) : 1;
  return { category: bits.join(" ") || undefined, page: Number.isSafeInteger(page) && page > 0 ? Math.min(page, 10000) : 1 };
}

function renderCatalogPage(source: SkillCatalogSource, result: Awaited<ReturnType<typeof browseSkillCatalog>>) {
  const command = source === "ecc" ? "/catalog_ECC" : "/catalog_Public";
  const labels = result.entries.map((entry, index) => `${(result.page - 1) * result.pageSize + index + 1}. ${entry.name} [${entry.category}; ${entry.activationMode}]\n${clip(entry.description, 210)}\nID: ${entry.id}`);
  const intro = `${source === "ecc" ? "ECC" : "Public API"} catalog · ${result.total} results · page ${result.page}/${result.pageCount}\nPinned/local read-only snapshot; no provider requests.\nCategories: ${result.categories.join(", ")}\n`;
  const help = `\nNext: ${command} <category> [page] or ${command} search <words>. Choose an item in the dashboard for proposal/approval.`;
  return `${intro}\n${labels.join("\n\n")}${help}`.slice(0, 3800);
}

export function isSkillCatalogTelegramCommand(text: string) {
  return parseCommand(text) !== null || /^\/(?:catalog_ecc|catalog_public|catalog_item|skill_tree)(?:@\w+)?(?:\s|$)/i.test(text.trim());
}

export async function handleOwnerSkillCatalogTelegramCommand(userId: number, text: string) {
  ownerAuthorization(userId, "telegram_bridge");
  const parsed = parseCommand(text);
  if (!parsed) return USAGE;
  const { command, args } = parsed;
  if (command === "catalog_ecc" || command === "catalog_public") {
    const source: SkillCatalogSource = command === "catalog_ecc" ? "ecc" : "public";
    return renderCatalogPage(source, await browseSkillCatalog({ source, ...parseCatalogArgs(args), pageSize: 8 }));
  }
  if (command === "catalog_item") {
    if (!/^(?:ecc|public):[a-z0-9:._/-]{1,220}$/i.test(args)) return "Use /catalog_item <item-id>. Copy the exact ID from the catalog result.";
    const source: SkillCatalogSource = args.toLowerCase().startsWith("ecc:") ? "ecc" : "public";
    const entry = await getSkillCatalogEntry(source, args);
    if (!entry) return "That item is not present in the pinned local catalog snapshot.";
    return [
      `${entry.name} [${entry.category}]`,
      entry.description,
      `Activation: ${entry.activationMode}; permissions: ${entry.requestedPermissions.join(", ") || "none"}; network: ${entry.requiresNetwork ? "required by source, not enabled" : "not required"}.`,
      `Dependencies: ${entry.dependencies.length ? entry.dependencies.join(", ") : "none declared"}.`,
      `Source version: ${entry.sourceVersion}`,
      `Source hash: ${entry.sourceHash}`,
      `Compatibility: ${entry.compatibility}`,
      `Documentation: ${entry.sourceUrl}`,
      "Approval/activation must be completed in the owner dashboard.",
    ].join("\n").slice(0, 3800);
  }

  if (!args) {
    const rows = await listSkillRegistryRevisions(userId);
    const visible = rows.filter(row => ["active", "approved", "proposed", "validated"].includes(row.status)).slice(0, 20);
    if (!visible.length) return "The /skill_tree is empty. Choose a supported catalog item in the dashboard to prepare a proposal.";
    return `Skill tree (SQLite, owner-scoped)\n${visible.map(row => `${row.name} ${row.revision} — ${row.status} (${row.activationMode})\n${row.skillId} · ${row.contentHash.slice(0, 12)}…`).join("\n\n")}\n\n${USAGE}`.slice(0, 3800);
  }

  const inspect = args.match(/^inspect\s+([a-z][a-z0-9]*(?:[-_][a-z0-9]+)*)$/i);
  if (inspect) {
    const rows = await listSkillRegistryRevisions(userId, inspect[1]);
    return rows.length ? rows.map(row => `${row.name} ${row.revision} — ${row.status}\nPurpose: ${clip(row.description, 500)}\nHash: ${row.contentHash}\nSource: ${row.sourceCatalog ?? "owner"} ${row.sourceVersion ?? ""}\nPermissions: ${row.permissions.join(", ") || "none"}; dependencies: ${row.dependencies.join(", ") || "none"}; mode: ${row.activationMode}.`).join("\n\n").slice(0, 3800) : "Skill not found in this owner's SQLite registry.";
  }
  const historyMatch = args.match(/^history\s+([a-z][a-z0-9]*(?:[-_][a-z0-9]+)*)$/i);
  if (historyMatch) {
    const events = await listSkillRegistryEvents(userId, historyMatch[1]);
    return events.length ? `History for ${historyMatch[1]}\n${events.map(event => `${event.action} · ${event.revision} · ${new Date(event.createdAt).toISOString()} · ${JSON.stringify(event.detail)}`).join("\n")}`.slice(0, 3800) : "No lifecycle events found for that skill.";
  }
  const rollbackMatch = args.match(/^rollback\s+([a-z][a-z0-9]*(?:[-_][a-z0-9]+)*)\s+to\s+(v?[1-9]\d*(?:\.\d+){0,2})$/i);
  if (rollbackMatch) {
    const result = await rollbackSkillTreeEntry(userId, rollbackMatch[1], rollbackMatch[2]);
    return `Rollback complete. ${result.fromRevision} is retained in history; ${result.activeRevision} is now active.`;
  }
  const disableMatch = args.match(/^disable\s+([a-z][a-z0-9]*(?:[-_][a-z0-9]+)*)$/i);
  if (disableMatch) {
    const revision = await disableSkillTreeEntry(userId, disableMatch[1]);
    return `${revision.name} is disabled. Its content and history remain stored; it will no longer be included in Ryze's prompt guidance.`;
  }
  return USAGE;
}
