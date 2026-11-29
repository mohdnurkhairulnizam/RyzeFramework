import { validateSourcePackage, serializeBackupPackageEvidence } from "../../server/backupPackageBoundary.ts";

const args = process.argv.slice(2);
const packageIndex = args.indexOf("--package");
const packageRoot = packageIndex >= 0 ? args[packageIndex + 1] : "";

if (!packageRoot) {
  process.stdout.write(serializeBackupPackageEvidence({
    schemaVersion: 1,
    packageKind: "source-package",
    packageId: null,
    sourceRevision: null,
    hashAlgorithm: "sha256",
    validation: "FAIL",
    reasonCode: "outside_disposable_root",
    entryCount: 0,
    forbiddenEntryCount: 0,
    unlistedEntryCount: 0,
    hashMismatchCount: 0,
    mutationAttempted: false,
    normalProfileAccessed: false,
    liveDatabaseAccessed: false,
    privateBackupAccessed: false,
    telegramSessionAccessed: false,
    mempalaceMode: "disabled",
    temporaryWorkspaceCleaned: true,
  }));
  process.exitCode = 2;
} else {
  const result = await validateSourcePackage(packageRoot);
  process.stdout.write(serializeBackupPackageEvidence(result));
  process.exitCode = result.validation === "PASS" ? 0 : 1;
}
