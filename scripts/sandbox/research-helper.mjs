#!/usr/bin/env node
/**
 * Ryze sandboxed research helper (runs INSIDE the verified OS sandbox).
 *
 * It performs exactly one bounded, read-only research operation against the
 * researcher snapshot root and prints one JSON line. It has no network code:
 * provider fetches go through the Ryze egress broker mailbox instead.
 *
 * Usage: node research-helper.mjs <request.json>
 * Request: { op: "read_file" | "list_dir" | "grep" | "stat", path?: string, pattern?: string, maxBytes?, maxResults? }
 */
import fs from "node:fs";
import path from "node:path";

const FORBIDDEN_SEGMENTS = new Set([".env", ".git", "node_modules", "secrets", "credentials", "data", "files", ".ssh", ".aws", ".npmrc"]);
const MAX_OUTPUT = 256 * 1024;

function emit(value) {
  const text = JSON.stringify(value);
  process.stdout.write(text.slice(0, MAX_OUTPUT) + "\n");
  process.exit(0);
}

function readRequest() {
  const file = process.argv[2];
  if (!file) emit({ ok: false, error: "missing-request-file" });
  const raw = fs.readFileSync(file, "utf8");
  if (Buffer.byteLength(raw) > 8192) emit({ ok: false, error: "request-too-large" });
  try { return JSON.parse(raw); } catch { emit({ ok: false, error: "invalid-json" }); }
}

function resolveInside(root, relative) {
  if (typeof relative !== "string" || relative.length > 400) throw new Error("invalid-path");
  const normalized = relative.replaceAll("\\", "/").replace(/^\.\//, "");
  if (normalized.startsWith("/") || /^[A-Za-z]:/.test(normalized) || normalized.split("/").includes("..")) throw new Error("path-escape-rejected");
  if (normalized.split("/").some(segment => FORBIDDEN_SEGMENTS.has(segment.toLowerCase()))) throw new Error("path-protected");
  const target = path.resolve(root, normalized);
  const real = fs.realpathSync(target);
  const realRoot = fs.realpathSync(root);
  if (real !== realRoot && !real.startsWith(realRoot + path.sep)) throw new Error("symlink-escape-rejected");
  return real;
}

function isProbablyBinary(buffer) {
  const sample = buffer.subarray(0, 4096);
  for (const byte of sample) if (byte === 0) return true;
  return false;
}

function main() {
  const root = process.env.RYZE_RESEARCH_ROOT;
  if (!root || !fs.existsSync(root)) emit({ ok: false, error: "research-root-missing" });
  const request = readRequest();
  const op = request.op;
  try {
    if (op === "stat") {
      const stat = fs.statSync(resolveInside(root, request.path));
      emit({ ok: true, kind: stat.isDirectory() ? "dir" : "file", size: stat.size });
    }
    if (op === "read_file") {
      const target = resolveInside(root, request.path);
      const maxBytes = Math.min(Number(request.maxBytes) || 32768, 65536);
      const stat = fs.statSync(target);
      if (!stat.isFile()) emit({ ok: false, error: "not-a-file" });
      const buffer = fs.readFileSync(target);
      if (isProbablyBinary(buffer.subarray(0, 4096))) emit({ ok: false, error: "binary-file" });
      emit({ ok: true, content: buffer.subarray(0, maxBytes).toString("utf8"), bytes: Math.min(buffer.length, maxBytes), truncated: buffer.length > maxBytes });
    }
    if (op === "list_dir") {
      const target = resolveInside(root, request.path || ".");
      const entries = fs.readdirSync(target, { withFileTypes: true }).slice(0, 500).map(entry => ({ name: entry.name.slice(0, 200), kind: entry.isDirectory() ? "dir" : entry.isFile() ? "file" : "other" })).filter(entry => !FORBIDDEN_SEGMENTS.has(entry.name.toLowerCase()));
      emit({ ok: true, entries });
    }
    if (op === "grep") {
      const pattern = String(request.pattern ?? "");
      if (!pattern || pattern.length > 200) emit({ ok: false, error: "invalid-pattern" });
      let matcher = null;
      if (request.regex === true) { try { matcher = new RegExp(pattern); } catch { emit({ ok: false, error: "invalid-regex" }); } }
      const maxResults = Math.min(Number(request.maxResults) || 40, 100);
      const start = resolveInside(root, request.path || ".");
      const matches = [];
      let filesScanned = 0;
      let bytesScanned = 0;
      const walk = directory => {
        for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
          if (matches.length >= maxResults || filesScanned >= 4000 || bytesScanned > 4 * 1024 * 1024) return;
          if (FORBIDDEN_SEGMENTS.has(entry.name.toLowerCase())) continue;
          const full = path.join(directory, entry.name);
          if (entry.isDirectory()) { walk(full); continue; }
          if (!entry.isFile()) continue;
          const stat = fs.statSync(full);
          if (stat.size > 512 * 1024) continue;
          const buffer = fs.readFileSync(full);
          filesScanned += 1;
          bytesScanned += buffer.length;
          if (isProbablyBinary(buffer.subarray(0, 2048))) continue;
          const lines = buffer.toString("utf8").split(/\r?\n/);
          for (let index = 0; index < lines.length && matches.length < maxResults; index += 1) {
            const line = lines[index].slice(0, 2000);
            const hit = matcher ? matcher.test(line) : line.includes(pattern);
            if (hit) matches.push({ file: path.relative(root, full).replaceAll("\\", "/"), line: index + 1, text: line.slice(0, 240) });
          }
        }
      };
      walk(start);
      emit({ ok: true, matches, filesScanned, bytesScanned });
    }
    emit({ ok: false, error: "unknown-operation" });
  } catch (error) {
    emit({ ok: false, error: String(error?.message ?? "operation-failed").slice(0, 200) });
  }
}

main();
