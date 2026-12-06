import { describe, expect, it } from "vitest";
import { planGitHubBrowserOperation } from "./githubBrowserExecutor";
import { assertSameOwner, ownerAuthorization, ownerChannelDescription } from "./ownerAuthorization";

describe("GitHub browser executor boundary", () => {
  it("plans a read-only repository inspection on the fixed GitHub origin", () => {
    const plan = planGitHubBrowserOperation({ owner: "mohdnurkhairulnizam", repo: "RyzeFramework", operation: "inspect_repository" });
    expect(plan.browserUrl).toBe("https://github.com/mohdnurkhairulnizam/RyzeFramework");
    expect(plan.risk).toBe("read_only");
    expect(plan.requiresOwnerApproval).toBe(false);
    expect(plan.requiresBrowserVerification).toBe(true);
  });

  it("requires explicit approval for writes and irreversible operations", () => {
    const branch = planGitHubBrowserOperation({ owner: "owner", repo: "repo", operation: "push_branch", branch: "feature/test" });
    const merge = planGitHubBrowserOperation({ owner: "owner", repo: "repo", operation: "merge_pull_request", branch: "feature/test" });
    expect(branch.risk).toBe("external_write");
    expect(branch.requiresOwnerApproval).toBe(true);
    expect(merge.risk).toBe("irreversible");
    expect(merge.requiresOwnerApproval).toBe(true);
  });

  it("rejects arbitrary origins, malformed repositories, and missing operation fields", () => {
    expect(() => planGitHubBrowserOperation({ owner: "owner", repo: "repo", operation: "inspect_repository", url: "https://evil.example" })).toThrow();
    expect(() => planGitHubBrowserOperation({ owner: "owner", repo: "repo", operation: "push_branch" })).toThrow(/explicit branch/);
    expect(() => planGitHubBrowserOperation({ owner: "owner", repo: "repo", operation: "create_release", releaseTag: "release/latest" })).toThrow();
  });
});

describe("shared owner authorization", () => {
  it("treats dashboard and Telegram as the same owner while marking Telegram as bridge-only", () => {
    const dashboard = ownerAuthorization(7, "dashboard");
    const telegram = ownerAuthorization(7, "telegram_bridge");
    expect(() => assertSameOwner(dashboard, telegram)).not.toThrow();
    expect(telegram.telegramIsBridgeOnly).toBe(true);
    expect(ownerChannelDescription("telegram_bridge")).toContain("communication bridge");
    expect(() => assertSameOwner(dashboard, ownerAuthorization(8, "telegram_bridge"))).toThrow();
  });
});
