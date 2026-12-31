import { createHash, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { link, mkdir, open, rm, stat, statfs } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { ENV } from "./_core/env";
import { createLocalAiStore } from "./localAiStore";
import { withLocalAiOperation } from "./localAiControl";
import { runKoboldCppManager } from "./windowsKoboldCppManager";

const HF_API = "https://huggingface.co/api";
const GITHUB_API = "https://api.github.com/repos/LostRuins/koboldcpp";
const MAX_API_BYTES = 2 * 1024 * 1024;
const MAX_MODEL_BYTES = 200 * 1024 ** 3;
const MAX_RUNTIME_BYTES = 500 * 1024 ** 2;
const DISK_RESERVE_BYTES = 1024 ** 3;
const MAX_SEARCH_RESULTS = 12;
const MAX_FILES_PER_REPO = 2_000;
const MAX_DOWNLOAD_REDIRECTS = 5;
const DOWNLOAD_TIMEOUT_MS = 30 * 60 * 1000;
const RUNTIME_TIMEOUT_MS = 10 * 60 * 1000;
const JOB_RETENTION_MS = 60 * 60 * 1000;

export type HuggingFaceSearchResult = { repoId: string; downloads: number; likes: number; license: string | null };
export type HuggingFaceGgufFile = { name: string; sizeBytes: number; sha256: string };
export type HuggingFaceRepoDetails = { repoId: string; revision: string; license: string | null; files: HuggingFaceGgufFile[] };
export type KoboldCppRuntimeRelease = { tag: string; assetName: "koboldcpp-nocuda.exe"; downloadUrl: string; sizeBytes: number; sha256: string; htmlUrl: string };
export type LocalAiSetupJob = {
  jobId: string;
  kind: "runtime" | "model";
  status: "running" | "completed" | "failed";
  phase: string;
  message: string;
  receivedBytes: number;
  totalBytes: number | null;
  startedAt: number;
  completedAt: number | null;
  modelId?: string;
  modelName?: string;
  error?: string;
  retryRequest?: { repoId: string; filename: string; revision: string; expectedSha256: string; expectedSizeBytes: number };
};

type OwnerJob = LocalAiSetupJob & { ownerId: number };
const jobs = new Map<string, OwnerJob>();
let activeJob: string | null = null;

function requireLocalOwner(ownerId: number) {
  if (!ENV.localMode) throw new Error("Local AI setup is available only in the authenticated local Ryze deployment.");
  if (!Number.isSafeInteger(ownerId) || ownerId <= 0) throw new Error("A valid authenticated owner is required.");
}
function printableString(value: unknown, max = 300): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value);
}
function validRepoId(value: unknown): value is string {
  return typeof value === "string" && value.length <= 180 && /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}\/[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(value);
}
function validRevision(value: unknown): value is string { return typeof value === "string" && /^[a-f0-9]{40}$/i.test(value); }
function validSha256(value: unknown): value is string { return typeof value === "string" && /^[a-f0-9]{64}$/i.test(value); }
function validModelFilename(value: unknown): value is string {
  return typeof value === "string" && value.length <= 500 && value.toLowerCase().endsWith(".gguf") && !value.startsWith("/") && !value.includes("\\") && value.split("/").every(part => part.length > 0 && part !== "." && part !== ".." && !/[\u0000-\u001f\u007f]/.test(part));
}
function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
function licenseFromMetadata(cardData: unknown, tags: unknown): string | null {
  const card = asRecord(cardData);
  if (printableString(card?.license, 120) && /^[A-Za-z0-9.+_-]+$/.test(card.license)) return card.license;
  if (Array.isArray(tags)) {
    const tag = tags.find(item => typeof item === "string" && /^license:[A-Za-z0-9.+_-]{1,100}$/.test(item));
    if (typeof tag === "string") return tag.slice("license:".length);
  }
  return null;
}
function isGated(value: unknown) { return value !== undefined && value !== null && value !== false; }
function readBoundedResponseBody(response: Response, maxBytes: number): Promise<Buffer> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) throw new Error("Official metadata response exceeded its size limit.");
  if (!response.body) throw new Error("Official metadata endpoint returned no response body.");
  return (async () => {
    const reader = response.body!.getReader();
    const chunks: Buffer[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) throw new Error("Official metadata response exceeded its size limit.");
        chunks.push(Buffer.from(value));
      }
    } finally {
      reader.releaseLock();
    }
    return Buffer.concat(chunks);
  })();
}
async function getOfficialJson(url: string, headers: Record<string, string> = {}): Promise<unknown> {
  const response = await fetch(url, { method: "GET", redirect: "error", headers: { Accept: "application/json", ...headers }, signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`Official metadata request failed with HTTP ${response.status}.`);
  try { return JSON.parse((await readBoundedResponseBody(response, MAX_API_BYTES)).toString("utf8")) as unknown; }
  catch (error) { if (error instanceof SyntaxError) throw new Error("Official metadata endpoint returned malformed JSON."); throw error; }
}

export function parseHuggingFaceSearch(value: unknown): HuggingFaceSearchResult[] {
  if (!Array.isArray(value) || value.length > 100) throw new Error("Hugging Face returned an invalid or oversized model search result.");
  return value.slice(0, MAX_SEARCH_RESULTS).flatMap(entry => {
    const item = asRecord(entry);
    if (!item) return [];
    const repoId = item?.id ?? item?.modelId;
    if (!validRepoId(repoId) || item.private === true || isGated(item.gated) || (Array.isArray(item.tags) && !item.tags.includes("gguf"))) return [];
    return [{ repoId, downloads: Number.isSafeInteger(item.downloads) && Number(item.downloads) >= 0 ? Number(item.downloads) : 0, likes: Number.isSafeInteger(item.likes) && Number(item.likes) >= 0 ? Number(item.likes) : 0, license: licenseFromMetadata(item.cardData, item.tags) }];
  });
}

export async function searchHuggingFaceGgufModels(query: string) {
  requireLocalOwner(1);
  const normalized = query.trim();
  if (normalized.length < 2 || normalized.length > 100 || /[\u0000-\u001f\u007f]/.test(normalized)) throw new Error("Enter a search term of 2 to 100 printable characters.");
  const url = new URL(`${HF_API}/models`);
  url.searchParams.set("search", normalized);
  url.searchParams.set("filter", "gguf");
  url.searchParams.set("limit", "30");
  url.searchParams.set("sort", "downloads");
  url.searchParams.set("direction", "-1");
  return parseHuggingFaceSearch(await getOfficialJson(url.toString()));
}

export function parseHuggingFaceModelInfo(value: unknown, expectedRepoId: string, expectedRevision?: string): HuggingFaceRepoDetails {
  const root = asRecord(value);
  if (!root || root.private === true || isGated(root.gated) || root.disabled === true) throw new Error("This Hugging Face repository is private, gated, disabled, or malformed; it cannot be offered for anonymous download.");
  const repoId = root.id ?? root.modelId;
  if (!validRepoId(repoId) || repoId.toLowerCase() !== expectedRepoId.toLowerCase()) throw new Error("Hugging Face repository identity did not match the requested repository.");
  const revision = root.sha;
  if (!validRevision(revision) || (expectedRevision && revision.toLowerCase() !== expectedRevision.toLowerCase())) throw new Error("Hugging Face did not confirm the requested immutable repository revision.");
  if (!Array.isArray(root.siblings) || root.siblings.length > MAX_FILES_PER_REPO) throw new Error("Hugging Face returned an invalid or oversized repository file list.");
  const files: HuggingFaceGgufFile[] = [];
  for (const entry of root.siblings) {
    const file = asRecord(entry);
    if (!file) continue;
    const name = file?.rfilename;
    if (!validModelFilename(name)) continue;
    const lfs = asRecord(file.lfs);
    const sha256 = lfs?.sha256 ?? file.sha256;
    const sizeBytes = file.size;
    if (!validSha256(sha256) || !Number.isSafeInteger(sizeBytes) || Number(sizeBytes) < 4 || Number(sizeBytes) > MAX_MODEL_BYTES) continue;
    files.push({ name, sizeBytes: Number(sizeBytes), sha256: String(sha256).toLowerCase() });
  }
  return { repoId, revision: revision.toLowerCase(), license: licenseFromMetadata(root.cardData, root.tags), files: files.slice(0, 300) };
}

export async function getHuggingFaceGgufFiles(repoId: string): Promise<HuggingFaceRepoDetails> {
  requireLocalOwner(1);
  if (!validRepoId(repoId)) throw new Error("Repository ID must use the Hugging Face owner/repository format.");
  const url = new URL(`${HF_API}/models/${repoId.split("/").map(encodeURIComponent).join("/")}`);
  url.searchParams.set("blobs", "true");
  const details = parseHuggingFaceModelInfo(await getOfficialJson(url.toString()), repoId);
  if (!details.files.length) throw new Error("This public GGUF repository has no files with both a bounded size and trusted SHA-256 metadata.");
  return details;
}

export function parseKoboldCppRelease(value: unknown): KoboldCppRuntimeRelease {
  const release = asRecord(value);
  const tag = release?.tag_name;
  const releaseHtmlUrl = release?.html_url;
  if (!release || release.draft === true || release.prerelease === true || !printableString(tag, 100) || !printableString(releaseHtmlUrl, 500)) throw new Error("GitHub returned an invalid, draft, or prerelease KoboldCpp release.");
  let releasePage: URL;
  try { releasePage = new URL(releaseHtmlUrl); } catch { throw new Error("KoboldCpp release metadata contained an invalid release page URL."); }
  if (releasePage.protocol !== "https:" || releasePage.hostname !== "github.com" || releasePage.pathname !== `/LostRuins/koboldcpp/releases/tag/${tag}` || releasePage.search || releasePage.hash) throw new Error("KoboldCpp release page is not the official LostRuins/koboldcpp repository.");
  if (!Array.isArray(release.assets) || release.assets.length > 500) throw new Error("GitHub returned an invalid release asset list.");
  const matches = release.assets.flatMap(item => {
    const asset = asRecord(item);
    if (asset?.name !== "koboldcpp-nocuda.exe") return [];
    const digest = asset.digest;
    const sizeBytes = asset.size;
    const downloadUrl = asset.browser_download_url;
    if (!printableString(downloadUrl, 1000) || !/^sha256:[a-f0-9]{64}$/i.test(String(digest)) || !Number.isSafeInteger(sizeBytes) || Number(sizeBytes) < 1 || Number(sizeBytes) > MAX_RUNTIME_BYTES) return [];
    let url: URL;
    try { url = new URL(downloadUrl); } catch { return []; }
    if (url.protocol !== "https:" || url.hostname !== "github.com" || url.username || url.password || url.search || url.hash || url.pathname !== `/LostRuins/koboldcpp/releases/download/${tag}/koboldcpp-nocuda.exe`) return [];
    return [{ tag, assetName: "koboldcpp-nocuda.exe" as const, downloadUrl: url.toString(), sizeBytes: Number(sizeBytes), sha256: String(digest).slice("sha256:".length).toLowerCase(), htmlUrl: releasePage.toString() }];
  });
  if (matches.length !== 1) throw new Error("The official KoboldCpp release does not contain exactly one Windows CPU-only asset with a GitHub SHA-256 digest and bounded size.");
  return matches[0];
}

export async function getKoboldCppRuntimeRelease(): Promise<KoboldCppRuntimeRelease> {
  requireLocalOwner(1);
  const value = await getOfficialJson(`${GITHUB_API}/releases/latest`, { "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "RyzeFramework-LocalAI-Setup" });
  return parseKoboldCppRelease(value);
}

function hfBinaryHostAllowed(hostname: string) {
  const host = hostname.toLowerCase();
  return host === "huggingface.co" || host.endsWith(".huggingface.co") || host === "hf.co" || host.endsWith(".hf.co");
}
function validateHfBinaryUrl(url: URL) {
  if (url.protocol !== "https:" || !hfBinaryHostAllowed(url.hostname) || url.username || url.password || (url.port && url.port !== "443")) throw new Error("Hugging Face download redirected outside the approved HTTPS Hugging Face domains.");
}
export function assertAllowedHuggingFaceDownloadUrl(value: string | URL) {
  let url: URL;
  try { url = value instanceof URL ? value : new URL(value); }
  catch { throw new Error("Hugging Face download URL is invalid."); }
  validateHfBinaryUrl(url);
  return url;
}
export function assertSufficientDownloadDiskSpace(availableBytes: number, requiredBytes: number, reserveBytes = DISK_RESERVE_BYTES) {
  if (!Number.isSafeInteger(availableBytes) || !Number.isSafeInteger(requiredBytes) || !Number.isSafeInteger(reserveBytes) || requiredBytes < 0 || reserveBytes < 0 || availableBytes < requiredBytes + reserveBytes) {
    throw new Error(`Insufficient free disk space: ${(availableBytes / 1024 ** 3).toFixed(2)} GiB available; ${(requiredBytes / 1024 ** 3).toFixed(2)} GiB download plus a ${(reserveBytes / 1024 ** 3).toFixed(2)} GiB safety reserve required.`);
  }
}
export function assertVerifiedGgufIdentity(actual: { sizeBytes: number; sha256: string; magic: string }, expected: Pick<HuggingFaceGgufFile, "sizeBytes" | "sha256">) {
  if (actual.sizeBytes !== expected.sizeBytes) throw new Error("Downloaded byte count did not match the trusted Hugging Face file size; staged data will be removed.");
  if (!validSha256(actual.sha256) || actual.sha256.toLowerCase() !== expected.sha256.toLowerCase()) throw new Error("Downloaded SHA-256 did not match the trusted Hugging Face LFS digest; staged data will be removed.");
  if (actual.magic !== "GGUF") throw new Error("Downloaded file did not have GGUF magic; staged data will be removed.");
}
async function fetchHfBinary(url: URL): Promise<Response> {
  let current = url;
  for (let redirect = 0; redirect <= MAX_DOWNLOAD_REDIRECTS; redirect++) {
    validateHfBinaryUrl(current);
    const response = await fetch(current, { method: "GET", redirect: "manual", headers: { Accept: "application/octet-stream" }, signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location || redirect === MAX_DOWNLOAD_REDIRECTS) throw new Error("Hugging Face returned an invalid or excessive download redirect chain.");
      current = new URL(location, current);
      continue;
    }
    if (!response.ok) throw new Error(`Hugging Face model download failed with HTTP ${response.status}.`);
    return response;
  }
  throw new Error("Hugging Face download redirect limit was exceeded.");
}
function modelResolveUrl(repoId: string, revision: string, filename: string) {
  const repo = repoId.split("/").map(encodeURIComponent).join("/");
  const file = filename.split("/").map(encodeURIComponent).join("/");
  const url = new URL(`https://huggingface.co/${repo}/resolve/${revision}/${file}`);
  url.searchParams.set("download", "true");
  return url;
}
export function safeModelBasename(repoId: string, filename: string, _sha256: string) {
  // Keep the original GGUF leaf name intact. KoboldCpp uses the filename to
  // recognize split models (for example, `-00001-of-00002.gguf`); appending a
  // content hash after that suffix can make a valid model look like an
  // invalid split file. The repository prefix still prevents common name
  // collisions, while the verified SHA-256 remains stored in the model record.
  const repoPart = repoId.replace("/", "_").normalize("NFKD").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[.-]+|[.-]+$/g, "").slice(0, 32);
  const originalPart = path.basename(filename, ".gguf").normalize("NFKD").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[.-]+|[.-]+$/g, "");
  const base = `${repoPart || "huggingface-model"}__${originalPart || "model"}`;
  return `${base}.gguf`;
}
async function assertFreeDisk(directory: string, requiredBytes: number) {
  const fs = await statfs(directory);
  const available = Number(fs.bavail) * Number(fs.bsize);
  assertSufficientDownloadDiskSpace(available, requiredBytes);
}
function cleanFinishedJobs() {
  const expiry = Date.now() - JOB_RETENTION_MS;
  for (const [id, job] of Array.from(jobs.entries())) if (job.status !== "running" && (job.completedAt ?? job.startedAt) < expiry) jobs.delete(id);
  while (jobs.size >= 100) {
    const oldest = Array.from(jobs.values()).filter(job => job.status !== "running").sort((a, b) => a.startedAt - b.startedAt)[0];
    if (!oldest) break;
    jobs.delete(oldest.jobId);
  }
}
function createJob(ownerId: number, kind: OwnerJob["kind"], phase: string, message: string, totalBytes: number | null) {
  cleanFinishedJobs();
  if (activeJob) throw new Error("A Local AI setup/download is already running. Wait for its status to finish before starting another.");
  const job: OwnerJob = { ownerId, jobId: randomUUID().replaceAll("-", ""), kind, status: "running", phase, message, receivedBytes: 0, totalBytes, startedAt: Date.now(), completedAt: null };
  jobs.set(job.jobId, job);
  activeJob = job.jobId;
  return job;
}
function publicJob(job: OwnerJob): LocalAiSetupJob {
  const { ownerId: _ownerId, ...result } = job;
  return { ...result };
}
export function getLocalAiSetupJob(ownerId: number, jobId: string): LocalAiSetupJob {
  requireLocalOwner(ownerId);
  const job = jobs.get(jobId);
  if (!job || job.ownerId !== ownerId) throw new Error("Setup job was not found for this owner.");
  return publicJob(job);
}
function finishJob(job: OwnerJob, details: Partial<OwnerJob> = {}) {
  Object.assign(job, details, { status: "completed", phase: "completed", message: details.message ?? "Setup completed.", completedAt: Date.now() });
}
function failJob(job: OwnerJob, error: unknown) {
  const message = error instanceof Error ? error.message.slice(0, 1_000) : "Local AI setup did not complete.";
  Object.assign(job, { status: "failed", phase: "failed", message, error: message, completedAt: Date.now() });
}
function releaseJob(job: OwnerJob) { if (activeJob === job.jobId) activeJob = null; }

export async function startKoboldCppRuntimeInstall(ownerId: number, expected: { tag: string; sizeBytes: number; sha256: string }) {
  requireLocalOwner(ownerId);
  if (process.platform !== "win32") throw new Error("Dashboard runtime installation is supported only on Windows.");
  const release = await getKoboldCppRuntimeRelease();
  if (release.tag !== expected.tag || release.sizeBytes !== expected.sizeBytes || release.sha256 !== expected.sha256.toLowerCase()) throw new Error("The official KoboldCpp release changed since it was shown. Check the latest runtime metadata and confirm the new asset before installing.");
  const modelsDirectory = ENV.koboldCppModelsDirectory;
  if (!modelsDirectory) throw new Error("Ryze could not resolve the default per-user KoboldCpp data directory.");
  await mkdir(modelsDirectory, { recursive: true });
  const runtimeDirectory = path.resolve(modelsDirectory, "..", "runtime");
  await mkdir(runtimeDirectory, { recursive: true });
  await assertFreeDisk(runtimeDirectory, release.sizeBytes);
  const job = createJob(ownerId, "runtime", "installing", `Installing official KoboldCpp ${release.tag} CPU-only runtime; the GitHub SHA-256 digest will be verified.`, release.sizeBytes);
  void withLocalAiOperation("runtime installation", async () => {
    try {
      const output = await runKoboldCppManager("InstallRuntime", undefined, { runtimeUri: release.downloadUrl, expectedSha256: release.sha256 });
      job.receivedBytes = release.sizeBytes;
      finishJob(job, { message: `Runtime ${release.tag} installed and integrity-verified. No model was downloaded or activated. ${output.slice(-400)}` });
    } catch (error) { failJob(job, error); }
    finally { releaseJob(job); }
  }).catch(error => { failJob(job, error); releaseJob(job); });
  return { jobId: job.jobId, release: { tag: release.tag, assetName: release.assetName, sizeBytes: release.sizeBytes, sha256: release.sha256, htmlUrl: release.htmlUrl } };
}

export async function startHuggingFaceModelDownload(ownerId: number, request: { repoId: string; filename: string; revision: string; expectedSha256: string; expectedSizeBytes: number }) {
  requireLocalOwner(ownerId);
  if (!validRepoId(request.repoId) || !validModelFilename(request.filename) || !validRevision(request.revision) || !validSha256(request.expectedSha256) || !Number.isSafeInteger(request.expectedSizeBytes) || request.expectedSizeBytes < 4 || request.expectedSizeBytes > MAX_MODEL_BYTES) throw new Error("The requested GGUF download identity is invalid or outside supported bounds.");
  const details = parseHuggingFaceModelInfo(await getOfficialJson(`${HF_API}/models/${request.repoId.split("/").map(encodeURIComponent).join("/")}?blobs=true&revision=${encodeURIComponent(request.revision)}`), request.repoId, request.revision);
  const file = details.files.find(candidate => candidate.name === request.filename);
  if (!file || file.sha256 !== request.expectedSha256.toLowerCase() || file.sizeBytes !== request.expectedSizeBytes) throw new Error("Hugging Face metadata no longer matches the repository revision, file size, and SHA-256 shown in the dashboard. Refresh model details before downloading.");
  const storeDirectory = ENV.koboldCppModelsDirectory;
  if (!storeDirectory) throw new Error("Ryze could not resolve the default per-user managed models directory.");
  await mkdir(storeDirectory, { recursive: true });
  await assertFreeDisk(storeDirectory, file.sizeBytes);
  const job = createJob(ownerId, "model", "downloading", `Downloading ${file.name} from ${details.repoId}@${details.revision}. It will be verified and registered, not activated.`, file.sizeBytes);
  job.retryRequest = { repoId: details.repoId, filename: file.name, revision: details.revision, expectedSha256: file.sha256, expectedSizeBytes: file.sizeBytes };
  void withLocalAiOperation("GGUF model download", async () => {
    const target = path.join(storeDirectory, safeModelBasename(details.repoId, file.name, file.sha256));
    const rootPrefix = path.resolve(storeDirectory) + path.sep;
    if (!path.resolve(target).startsWith(rootPrefix)) throw new Error("The generated model destination escaped the managed folder.");
    const stage = path.join(storeDirectory, `.ryze-download-${job.jobId}.tmp`);
    try {
      await assertFreeDisk(storeDirectory, file.sizeBytes);
      try {
        const existing = await stat(target);
        if (existing.size !== file.sizeBytes) throw new Error("A different file already occupies the content-addressed model destination; it was preserved.");
        const localHash = await hashFile(target);
        if (localHash !== file.sha256) throw new Error("A file already occupies the destination but its SHA-256 does not match; it was preserved.");
        const store = await createLocalAiStore(storeDirectory);
        const model = await store.registerModel(ownerId, { modelPath: target, displayName: `${details.repoId} · ${path.basename(file.name)}`.slice(0, 120), knownLimitations: [`Hugging Face ${details.repoId}@${details.revision}; license ${details.license ?? "not declared"}; public source not malware-scanned.`.slice(0, 240)] });
        finishJob(job, { receivedBytes: file.sizeBytes, modelId: model.modelId, modelName: model.displayName, message: `Existing verified GGUF registered. It was not selected or activated.` });
        return;
      } catch (error) {
        if (!(error && typeof error === "object" && "code" in error && (error as NodeJS.ErrnoException).code === "ENOENT")) throw error;
      }
      const url = modelResolveUrl(details.repoId, details.revision, file.name);
      const response = await fetchHfBinary(url);
      const contentLengthHeader = response.headers.get("content-length");
      const contentLength = contentLengthHeader === null ? null : Number(contentLengthHeader);
      if (contentLength !== null && (!Number.isSafeInteger(contentLength) || contentLength !== file.sizeBytes)) throw new Error("The download server's Content-Length did not match the trusted Hugging Face file size.");
      if (!response.body) throw new Error("Hugging Face returned no model download body.");
      const hash = createHash("sha256");
      let received = 0;
      const integrity = new Transform({ transform(chunk: Buffer, _encoding, callback) {
        received += chunk.byteLength;
        job.receivedBytes = received;
        if (received > file.sizeBytes) return callback(new Error("Downloaded bytes exceeded the trusted Hugging Face file size; staged data will be removed."));
        hash.update(chunk);
        callback(null, chunk);
      } });
      await pipeline(ReadableFromWeb(response.body), integrity, createWriteStream(stage, { flags: "wx", mode: 0o600 }));
      const actualHash = hash.digest("hex");
      const handle = await open(stage, "r");
      let magicValue = "";
      try {
        const magic = Buffer.alloc(4);
        const { bytesRead } = await handle.read(magic, 0, 4, 0);
        if (bytesRead === 4) magicValue = magic.toString("ascii");
      } finally { await handle.close(); }
      const stageInfo = await stat(stage);
      if (received !== stageInfo.size) throw new Error("Staged GGUF byte count changed during verification; staged data will be removed.");
      assertVerifiedGgufIdentity({ sizeBytes: stageInfo.size, sha256: actualHash, magic: magicValue }, file);
      try { await link(stage, target); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new Error("The model destination appeared during download; the existing file was preserved and the downloaded stage discarded."); throw error; }
      await rm(stage, { force: true });
      const store = await createLocalAiStore(storeDirectory);
      const model = await store.registerModel(ownerId, { modelPath: target, displayName: `${details.repoId} · ${path.basename(file.name)}`.slice(0, 120), knownLimitations: [`Hugging Face ${details.repoId}@${details.revision}; license ${details.license ?? "not declared"}; public source not malware-scanned.`.slice(0, 240)] });
      finishJob(job, { receivedBytes: file.sizeBytes, modelId: model.modelId, modelName: model.displayName, message: `GGUF downloaded, size/SHA-256/signature verified, and registered. It was not selected or activated.` });
    } catch (error) {
      await rm(stage, { force: true }).catch(() => undefined);
      throw error;
    }
  }).catch(error => failJob(job, error)).finally(() => releaseJob(job));
  return { jobId: job.jobId, repoId: details.repoId, filename: file.name, revision: details.revision, sizeBytes: file.sizeBytes, sha256: file.sha256, license: details.license };
}

function ReadableFromWeb(body: ReadableStream<Uint8Array>) { return Readable.fromWeb(body as never); }
async function hashFile(filePath: string): Promise<string> {
  const { createReadStream } = await import("node:fs");
  const hash = createHash("sha256");
  await new Promise<void>((resolve, reject) => {
    const input = createReadStream(filePath);
    input.on("data", chunk => hash.update(chunk));
    input.once("error", reject);
    input.once("end", resolve);
  });
  return hash.digest("hex");
}
