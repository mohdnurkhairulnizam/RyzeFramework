import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getVerifiedSandboxProvider, inspectSandboxBoundary } from "../../server/sandboxBoundary";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "ryze-node-appcontainer-compat-"));
try {
  const boundary = await inspectSandboxBoundary({ force: true });
  const provider = await getVerifiedSandboxProvider();
  const result = provider ? await provider.run({
    command: process.execPath,
    args: ["-e", "process.stdout.write('ryze-node-runtime-ok')"],
    cwd: root,
    env: { HOME: root, TEMP: root, TMP: root, TMPDIR: root, TZ: "UTC", NODE_NO_WARNINGS: "1" },
    readOnlyPaths: [path.dirname(process.execPath)],
    writablePaths: [root],
    timeoutMs: 10_000,
    maxOutputBytes: 8_192,
  }) : null;
  const summary = {
    node: process.version,
    execPath: process.execPath,
    boundary: { status: boundary.status, provider: boundary.provider, mechanism: boundary.mechanism },
    result: result ? {
      status: result.status,
      exitCode: result.exitCode,
      durationMs: result.durationMs,
      stdout: result.stdout.slice(0, 200),
      stderr: result.stderr.slice(0, 2000),
    } : null,
  };
  console.log(JSON.stringify(summary, null, 2));
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
