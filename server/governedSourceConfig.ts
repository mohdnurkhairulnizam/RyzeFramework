import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { ENV } from "./_core/env";

const fullSha = /^[0-9a-f]{40}$/;

function git(repositoryRoot: string, args: string[]) {
  return execFileSync("git", ["-C", repositoryRoot, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

export type GovernedSourceConfiguration = {
  repositoryRoot: string;
  commit: string;
  tree: string;
};

export function resolveConfiguredGovernedSource(input: Partial<GovernedSourceConfiguration> = {}): GovernedSourceConfiguration {
  const repositoryRoot = path.resolve(input.repositoryRoot ?? ENV.governedSourceRepositoryRoot);
  const commit = input.commit ?? ENV.governedSourceCommit;
  const expectedTree = input.tree ?? ENV.governedSourceTree;
  if (!input.repositoryRoot && !ENV.governedSourceRepositoryRoot) throw new Error("Governed source repository is not explicitly configured.");
  if (!fullSha.test(commit) || !fullSha.test(expectedTree)) throw new Error("Governed source requires a full commit SHA and full expected tree SHA.");
  if (!fs.existsSync(repositoryRoot) || !fs.statSync(repositoryRoot).isDirectory()) throw new Error("Configured governed source repository is unavailable.");
  if (git(repositoryRoot, ["rev-parse", "--is-inside-work-tree"]) !== "true") throw new Error("Configured governed source is not a Git worktree.");
  if (git(repositoryRoot, ["status", "--porcelain", "--untracked-files=all"])) throw new Error("Configured governed source must be clean and contain no untracked files.");
  if (git(repositoryRoot, ["rev-parse", `${commit}^{commit}`]) !== commit) throw new Error("Configured governed source commit could not be verified.");
  if (git(repositoryRoot, ["rev-parse", `${commit}^{tree}`]) !== expectedTree) throw new Error("Configured governed source tree does not match the approved tree.");
  return { repositoryRoot, commit, tree: expectedTree };
}
