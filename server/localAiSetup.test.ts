import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  assertAllowedHuggingFaceDownloadUrl,
  assertSufficientDownloadDiskSpace,
  assertVerifiedGgufIdentity,
  parseHuggingFaceModelInfo,
  parseHuggingFaceSearch,
  parseKoboldCppRelease,
  safeModelBasename,
} from "./localAiSetup";

const root = path.resolve(import.meta.dirname, "..");
const sha = "b139949c5bd74937ad8ed8c8cf3d9ffb1e99c866c823204dc42c0d91fa181897";
const revision = "a".repeat(40);

it("preserves KoboldCpp GGUF split-file suffixes in managed filenames", () => {
  const name = safeModelBasename("unsloth/Qwen3.8-Flash-Next-GGUF", "Qwen3.8-Flash-Next-BF16-0.gguf", sha);
  expect(name).toBe("unsloth_Qwen3.8-Flash-Next-GGUF__Qwen3.8-Flash-Next-BF16-0.gguf");
  expect(name).not.toContain(sha.slice(0, 12));
});

function huggingFaceInfo(overrides: Record<string, unknown> = {}) {
  return {
    id: "owner/tiny-gguf",
    sha: revision,
    private: false,
    gated: false,
    cardData: { license: "apache-2.0" },
    tags: ["gguf", "license:apache-2.0"],
    siblings: [
      { rfilename: "Tiny-Q4_K_M.gguf", size: 1_048_576, lfs: { sha256: sha } },
      { rfilename: "no-digest.gguf", size: 100 },
      { rfilename: "../escape.gguf", size: 200, lfs: { sha256: sha } },
      { rfilename: "notes.txt", size: 300, lfs: { sha256: sha } },
    ],
    ...overrides,
  };
}

function githubRelease(overrides: Record<string, unknown> = {}) {
  return {
    tag_name: "v1.127.1",
    html_url: "https://github.com/LostRuins/koboldcpp/releases/tag/v1.127.1",
    draft: false,
    prerelease: false,
    assets: [{
      name: "koboldcpp-nocuda.exe",
      size: 91_535_700,
      digest: `sha256:${"c".repeat(64)}`,
      browser_download_url: "https://github.com/LostRuins/koboldcpp/releases/download/v1.127.1/koboldcpp-nocuda.exe",
    }],
    ...overrides,
  };
}

describe("dashboard-managed Local AI setup metadata", () => {
  it("limits Hugging Face search results to public GGUF repositories and displays license metadata", () => {
    const result = parseHuggingFaceSearch([
      { id: "owner/good", downloads: 12, likes: 4, tags: ["gguf", "license:mit"] },
      { id: "owner/private", private: true, tags: ["gguf"] },
      { id: "owner/gated", gated: true, tags: ["gguf"] },
      { id: "owner/gated-auto", gated: "auto", tags: ["gguf"] },
      { id: "owner/gated-manual", gated: "manual", tags: ["gguf"] },
      { id: "owner/not-gguf", tags: ["text-generation"] },
      { id: "../bad", tags: ["gguf"] },
    ]);
    expect(result).toEqual([{ repoId: "owner/good", downloads: 12, likes: 4, license: "mit" }]);
  });

  it("accepts only pinned public repository GGUF files with bounded size and trusted LFS SHA-256", () => {
    const parsed = parseHuggingFaceModelInfo(huggingFaceInfo(), "owner/tiny-gguf", revision);
    expect(parsed).toEqual({
      repoId: "owner/tiny-gguf",
      revision,
      license: "apache-2.0",
      files: [{ name: "Tiny-Q4_K_M.gguf", sizeBytes: 1_048_576, sha256: sha }],
    });
    expect(() => parseHuggingFaceModelInfo(huggingFaceInfo({ gated: true }), "owner/tiny-gguf")).toThrow(/private, gated/);
    expect(() => parseHuggingFaceModelInfo(huggingFaceInfo({ gated: "auto" }), "owner/tiny-gguf")).toThrow(/private, gated/);
    expect(() => parseHuggingFaceModelInfo(huggingFaceInfo({ gated: "manual" }), "owner/tiny-gguf")).toThrow(/private, gated/);
    expect(() => parseHuggingFaceModelInfo(huggingFaceInfo(), "attacker/repo")).toThrow(/identity/);
    expect(() => parseHuggingFaceModelInfo(huggingFaceInfo(), "owner/tiny-gguf", "f".repeat(40))).toThrow(/immutable repository revision/);
    expect(() => parseHuggingFaceModelInfo({ ...huggingFaceInfo(), siblings: Array.from({ length: 2001 }, () => ({ rfilename: "x.gguf", size: 10, lfs: { sha256: sha } })) }, "owner/tiny-gguf")).toThrow(/file list/);
  });

  it("refuses KoboldCpp releases without the official CPU-only asset and GitHub SHA-256 digest", () => {
    const runtime = parseKoboldCppRelease(githubRelease());
    expect(runtime.assetName).toBe("koboldcpp-nocuda.exe");
    expect(runtime.tag).toBe("v1.127.1");
    expect(runtime.sha256).toBe("c".repeat(64));
    expect(() => parseKoboldCppRelease(githubRelease({ assets: [{ name: "koboldcpp-nocuda.exe", size: 100, browser_download_url: "https://github.com/LostRuins/koboldcpp/releases/download/v1.127.1/koboldcpp-nocuda.exe" }] }))).toThrow(/GitHub SHA-256 digest/);
    expect(() => parseKoboldCppRelease(githubRelease({ assets: [{ ...githubRelease().assets[0], browser_download_url: "https://evil.example/koboldcpp-nocuda.exe" }] }))).toThrow(/exactly one Windows CPU-only asset/);
    expect(() => parseKoboldCppRelease(githubRelease({ prerelease: true }))).toThrow(/draft, or prerelease/);
  });

  it("restricts model binary redirects to HTTPS Hugging Face domains", () => {
    expect(assertAllowedHuggingFaceDownloadUrl("https://cdn-lfs.huggingface.co/object?signature=redacted").hostname).toBe("cdn-lfs.huggingface.co");
    expect(assertAllowedHuggingFaceDownloadUrl("https://cas-bridge.xethub.hf.co/object?token=redacted").hostname).toBe("cas-bridge.xethub.hf.co");
    for (const url of [
      "http://huggingface.co/model.gguf",
      "https://huggingface.co.evil.example/model.gguf",
      "https://evil.example/model.gguf",
      "https://user@huggingface.co/model.gguf",
      "https://huggingface.co:8443/model.gguf",
    ]) expect(() => assertAllowedHuggingFaceDownloadUrl(url)).toThrow(/approved HTTPS Hugging Face domains/);
    expect(() => assertAllowedHuggingFaceDownloadUrl("not a URL")).toThrow(/invalid/);
  });

  it("preflights full-download storage plus a reserve and rejects size/hash/signature mismatch", () => {
    const gib = 1024 ** 3;
    expect(() => assertSufficientDownloadDiskSpace(3 * gib, 2 * gib, gib)).not.toThrow();
    expect(() => assertSufficientDownloadDiskSpace(3 * gib - 1, 2 * gib, gib)).toThrow(/Insufficient free disk space/);
    expect(() => assertSufficientDownloadDiskSpace(Number.NaN, 1, 1)).toThrow(/Insufficient free disk space/);
    const expected = { sizeBytes: 4, sha256: sha };
    expect(() => assertVerifiedGgufIdentity({ sizeBytes: 4, sha256: sha, magic: "GGUF" }, expected)).not.toThrow();
    expect(() => assertVerifiedGgufIdentity({ sizeBytes: 3, sha256: sha, magic: "GGUF" }, expected)).toThrow(/file size/);
    expect(() => assertVerifiedGgufIdentity({ sizeBytes: 4, sha256: "d".repeat(64), magic: "GGUF" }, expected)).toThrow(/SHA-256/);
    expect(() => assertVerifiedGgufIdentity({ sizeBytes: 4, sha256: sha, magic: "NOPE" }, expected)).toThrow(/GGUF magic/);
  });

  it("stages downloads with exclusive temporary files, cleans failures, registers without activation, and does not accept arbitrary URLs", () => {
    const setup = readFileSync(path.join(root, "server", "localAiSetup.ts"), "utf8");
    expect(setup).toContain("createWriteStream(stage, { flags: \"wx\", mode: 0o600 })");
    expect(setup).toContain("await rm(stage, { force: true }).catch(() => undefined)");
    expect(setup).toContain("await link(stage, target)");
    expect(setup).toContain("await store.registerModel(ownerId");
    expect(setup).toContain("It was not selected or activated");
    expect(setup).not.toContain("runKoboldCppManager(\"Activate\"");
    expect(setup).toContain('const HF_API = "https://huggingface.co/api"');
    expect(setup).toContain('new URL(`https://huggingface.co/${repo}/resolve/${revision}/${file}`)');
    expect(setup).toContain("redirect: \"manual\"");
    expect(setup).toContain("fetchHfBinary(url)");
  });
});
