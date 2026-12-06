import { readFile } from "node:fs/promises";

export type PublicApiCatalogEntry = {
  name: string;
  description: string;
  auth: string;
  https: "Yes" | "No" | "Unknown";
  cors: "Yes" | "No" | "Unknown";
  documentationUrl: string;
  category: string;
  status: "catalog-only" | "configured" | "adapter-available" | "disabled-by-policy";
};

const HTTPS_VALUES = new Set(["Yes", "No", "Unknown"]);
const CORS_VALUES = new Set(["Yes", "No", "Unknown"]);

function cleanCell(value: string): string {
  return value.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
}

function parseLink(value: string): { label: string; url: string } | null {
  const match = value.match(/^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/i);
  return match ? { label: cleanCell(match[1]), url: match[2] } : null;
}

function splitRow(line: string): string[] {
  return line.replace(/^\|/, "").replace(/\|$/, "").split("|").map(cleanCell);
}

export function normalizePublicApiEntry(raw: Partial<PublicApiCatalogEntry>): PublicApiCatalogEntry {
  const https = raw.https && HTTPS_VALUES.has(raw.https) ? raw.https : "Unknown";
  const cors = raw.cors && CORS_VALUES.has(raw.cors) ? raw.cors : "Unknown";
  const documentationUrl = raw.documentationUrl?.trim() ?? "";
  if (!raw.name?.trim() || !documentationUrl.match(/^https:\/\//i)) throw new Error("Catalog entries require a name and HTTPS documentation URL.");
  return {
    name: raw.name.trim().slice(0, 160),
    description: (raw.description ?? "").trim().slice(0, 500),
    auth: (raw.auth ?? "Unknown").trim().slice(0, 80),
    https,
    cors,
    documentationUrl,
    category: (raw.category ?? "Uncategorized").trim().slice(0, 100),
    status: raw.status ?? "catalog-only",
  };
}

/** Parses the standard public-apis Markdown table format; malformed rows fail closed. */
export function parsePublicApisMarkdown(markdown: string, category: string): PublicApiCatalogEntry[] {
  const entries: PublicApiCatalogEntry[] = [];
  for (const line of markdown.split(/\r?\n/)) {
    if (!line.trim().startsWith("|")) continue;
    const cells = splitRow(line);
    if (cells.length < 5 || /^[-\s]+$/.test(cells[0])) continue;
    const link = parseLink(cells[0]);
    if (!link) continue;
    try {
      entries.push(normalizePublicApiEntry({
        name: link.label,
        description: cells[1],
        auth: cells[2],
        https: cells[3] as PublicApiCatalogEntry["https"],
        cors: cells[4] as PublicApiCatalogEntry["cors"],
        documentationUrl: link.url,
        category,
      }));
    } catch {
      // Catalog ingestion is read-only and fail-closed for malformed rows.
    }
  }
  return entries;
}

export function searchPublicApiCatalog(entries: readonly PublicApiCatalogEntry[], query: string, filters?: { category?: string; auth?: string; https?: PublicApiCatalogEntry["https"]; cors?: PublicApiCatalogEntry["cors"] }): PublicApiCatalogEntry[] {
  const needle = query.trim().toLowerCase();
  return entries.filter(entry => {
    if (needle && !`${entry.name} ${entry.description} ${entry.category}`.toLowerCase().includes(needle)) return false;
    if (filters?.category && entry.category !== filters.category) return false;
    if (filters?.auth && entry.auth !== filters.auth) return false;
    if (filters?.https && entry.https !== filters.https) return false;
    if (filters?.cors && entry.cors !== filters.cors) return false;
    return true;
  }).slice(0, 100);
}

/** Load only the vendored read-only snapshot; this function never contacts providers. */
export async function loadVendedPublicApiCatalog(markdownPath: string): Promise<PublicApiCatalogEntry[]> {
  const markdown = await readFile(markdownPath, "utf8");
  let category = "Uncategorized";
  const entries: PublicApiCatalogEntry[] = [];
  for (const line of markdown.split(/\r?\n/)) {
    const heading = line.match(/^###\s+(.+?)\s*$/);
    if (heading) {
      category = cleanCell(heading[1]);
      continue;
    }
    if (line.trim().startsWith("|")) entries.push(...parsePublicApisMarkdown(line, category));
  }
  return entries;
}
