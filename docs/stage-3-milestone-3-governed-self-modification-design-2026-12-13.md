# Stage 3 Milestone 3: governed self-modification workspace

> **Superseded active plan notice — 14 December 2026:** This original image-slice design remains historical context and acceptance evidence. Active Stage 3 planning now uses [`stage-3-governed-opencode-self-evolution-plan-2026-12-14.md`](./stage-3-governed-opencode-self-evolution-plan-2026-12-14.md), which reuses OpenCode as the governed builder and adds durable action journaling, watchdog crash recovery, checkpoint rollback, and bounded retry. The task-specific confirmation-code wording below is superseded by the Settings-configured master approval code.

Branch: `feature/stage3-governed-promotion`

Date: 13 December 2026

## Goal

Milestone 3 gives Ryze a controlled way to improve its own capabilities from the dashboard or an authorized owner channel. Ryze should be able to inspect its installed implementation, recognize a missing capability, prepare a skill or code change, test the change, show the owner the exact proposal and results, and apply it after explicit approval.

The first user-facing example is:

> Create an image of a cat.

If image creation is not available, Ryze should explain the gap, prepare a bounded image-generation capability proposal, validate it, obtain owner approval, generate the image through an approved provider boundary, and deliver the resulting file to the owner.

The VM remains the execution boundary. The workspace must still prevent a model, prompt, skill, or provider response from turning Ryze into an unrestricted shell, filesystem browser, credential holder, or deployment agent.

## One approval, then autonomous bounded completion

The owner does not want Ryze to ask for routine permission at every step. For a task such as `Create an image of a cat`, Ryze should prepare one complete task-and-capability proposal and request one approval. After that approval, Ryze should continue through the full bounded loop without asking routine follow-up questions:

```text
understand goal
  → identify capability gap
  → prepare proposal
  → receive one owner approval
  → build or update the skill
  → test and repair bounded failures
  → checkpoint
  → execute the task
  → deliver the cat image
```

The approval covers the complete declared scope. It must include the allowed development paths, provider recipes, maximum attempts, time limit, cost or quota limit, output type, delivery channel, and stop conditions. Ryze may choose among those already-approved methods and retry a useful alternative without asking again. It may not expand the scope, add an unapproved provider, access a new credential, change the delivery target, or perform a new high-risk action under the old approval.

Routine failures should be handled inside the loop. Ryze can inspect the bounded failure category, try a different approved method, repair a permitted proposal, rerun the relevant checks, and continue. It must stop and report when the attempt, time, cost, or repair budget is exhausted; when every approved method has failed; when the task needs a capability outside the approval; or when a safety, authorization, credential, or irreversible-action gate is reached. It must not ask the owner the same routine question repeatedly, and it must not retry the same failed method expecting a different result.

## What Ryze should do

For a request such as `Create an image of a cat`, Ryze should:

1. Read the current capability registry and identify that image generation is missing or unavailable.
2. Create a goal record with the owner, requested result, requested delivery channel, and a bounded success condition.
3. Search only the approved local skill and provider catalog. Catalog metadata must not grant execution access.
4. Prepare a `skill proposal` that describes the new capability, the fixed provider boundary, required permissions, input and output contract, validation plan, rollback plan, and delivery behavior.
5. Show the owner the proposal, exact files or configuration changes, provider boundary, expected cost if known, and risks.
6. Build the proposal in an isolated self-modification workspace. The proposal must not edit the active installation.
7. Run static policy checks, unit tests, type checks, build checks, and a provider-free dry run where possible.
8. Request one-time owner approval from the dashboard or authorized Telegram chat. Approval must be tied to the exact proposal hash and exact requested task.
9. Apply the approved change through a checkpointed promotion step.
10. Re-scan capabilities and run the new skill through its fixed adapter.
11. Save the generated image as a local artifact with bounded metadata and deliver it through the approved owner channel.
12. Record the proposal, approval, test evidence, execution result, delivery result, and rollback checkpoint in the audit history.

## The first image-generation capability

The first implementation should use a provider-specific `image_generation` adapter rather than allowing arbitrary code to call arbitrary URLs. The adapter should accept a bounded prompt and fixed output options, and return a generated image artifact plus safe metadata.

The proposed contract is:

```text
skill key:        ryze_image_generation
permission:       L0_READ plus approved external generation
input:            bounded text prompt and fixed image options
output:           local image artifact and sanitized metadata
provider:         one registered image-generation recipe
network:          only the registered provider boundary
credentials:      provider-managed reference, never raw values in Ryze memory
side effects:     provider generation and owner delivery only after task approval
```

The initial version should support a small fixed option set, such as prompt, size from an allowlist, and output format from an allowlist. It should reject arbitrary headers, arbitrary URLs, arbitrary code, raw credential input, browser cookies, and provider-specific options that have not been reviewed.

Image creation is lower risk than a purchase or public post, but it still has external cost and sends prompt content to a provider. The task proposal must show the provider, model if applicable, expected cost or quota effect when available, and delivery destination before approval.

## Self-modification workspace

Ryze should not patch the live installation directly. It should use a separate workspace with these areas:

```text
self-modification/
  snapshots/       immutable source or skill snapshots
  proposals/       structured proposal records and hashes
  worktrees/       isolated candidate changes
  test-results/    bounded test and build evidence
  checkpoints/     rollback metadata and backups
  artifacts/       generated files awaiting owner delivery
  audit/           append-only sanitized decision records
```

The workspace must enforce:

- A fixed source root and approved path allowlist.
- Maximum changed files, bytes, and dependency changes per proposal.
- No access to `.env`, provider-key databases, Telegram sessions, private keys, tokens, or unrelated user files.
- No modification of authorization, approval, rollback, audit, or safety code without a separate higher-risk review class.
- No network access during static validation or tests unless the test uses an explicitly registered local fixture.
- No direct process creation from generated skill code.
- No automatic dependency download or install from a generated proposal.
- No promotion when tests, policy checks, or hash checks fail.
- A checkpoint before activation and a recovery path that restores the previous active version.

## Proposal lifecycle

The self-modification lifecycle should be separate from the existing catalog-adapter lifecycle but use the same fail-closed ideas:

```text
requested
  → capability_gap_confirmed
  → proposal_ready
  → isolated
  → tested
  → owner_approved
  → checkpointed
  → promoted
  → executed
  → delivered
```

Failure states are explicit:

```text
rejected, blocked, test_failed, promotion_failed, execution_failed, delivery_failed, rolled_back
```

A proposal cannot skip from `requested` to `promoted`. A failed or expired approval cannot be reused. A changed proposal hash invalidates the approval.

## Owner approval from dashboard and Telegram — historical contract

The dashboard and Telegram should create the same structured approval command. The channel is different, but the authorization rules must be identical.

An approval must include:

- Owner identity.
- Authorized channel.
- Exact proposal ID and proposal hash.
- Exact task goal.
- Exact skill or code change.
- Exact provider and delivery target.
- Expiry time.
- One-time nonce.
- Risk class.
- Master-code verification result.

The current implementation uses one owner-configured master approval code from Settings. It is stored only as a SHA-256 verifier and is never returned to the dashboard, copied into model context, task memory, logs, Telegram messages, exports, or generated code. The master code is not blanket authorization: every approval remains bound to the exact proposal ID, proposal hash, goal, channel, delivery target, and expiry. The earlier task-specific-code design is retained here only as historical context and must not be used for active testing.

Telegram approval should only be accepted from an already authorized owner chat or owner account. A message from an unknown chat, a forwarded message, or a message that omits the exact proposal binding must fail closed.

## Example: image request from start to delivery

The target interaction is:

```text
Owner: Create an image of a cat.

Ryze: Image generation is not currently installed. I prepared proposal
      proposal_123 for the bounded image-generation skill.
      Provider: approved-provider
      Output: one PNG artifact
      Delivery: this owner chat
      Expiry: 10 minutes
      Approval required: yes

Owner: Approve proposal_123 for this cat image with the master code configured in Settings.

Ryze: Proposal approved. Static tests passed. Checkpoint created.
      Generating one image through the registered provider recipe.

Ryze: The image was generated and delivered as cat-image.png.
      Proposal: proposal_123
      Result: success
      Provider details and confirmation code are not included in the message.
```

If the request changes from `a cat` to `a cat in a specific private website` or changes the delivery target, the original approval must not apply. Ryze must create a new proposal or request a new task confirmation.

## Risk classes

Milestone 3 should begin with capability development and execution that have bounded, reversible effects:

| Class | Initial treatment |
|---|---|
| Read-only inspection | May run without approval when owner-scoped and redacted. |
| Local proposal and tests | May run without approval in the isolated workspace. |
| Image generation | Requires task approval because it sends prompt data to a provider and may consume quota. |
| Owner file delivery | Requires the task approval to name the exact delivery channel and artifact. |
| Private-page retrieval | Separate capability and separate approval. Not included in the first image slice. |
| Login or credential use | Separate high-risk workflow with dedicated credential handling. Not included in the first image slice. |
| Purchase, financial action, public post, or destructive action | Separate high-risk workflow and confirmation. Not included in the first image slice. |
| Changes to safety, authorization, rollback, or audit code | Blocked by the first self-modification version and requires a later security review. |

## Implementation order

### M3.1 Capability-gap and proposal model

Add owner-scoped tables and types for self-modification goals, proposals, immutable proposal snapshots, approvals, checkpoints, test evidence, artifacts, and delivery records.

### M3.2 Isolated workspace service

Implement snapshot creation, approved-path checks, proposal hashing, bounded workspace creation, file-change reporting, and cleanup. Add tests proving that secrets, unrelated paths, and disallowed files are never copied into the workspace.

### M3.3 Skill proposal and validation service

Implement proposal generation for an allowlisted skill class. Start with the image-generation adapter. Add static checks for provider boundary, permission level, input/output contract, dependency policy, and generated-code restrictions.

### M3.4 Test and build gate

Run the candidate skill in a provider-free fixture. Then run the repository's focused tests, type check, and local build inside the bounded workspace. Record hashes and results. Do not promote on partial or stale evidence.

### M3.5 Dashboard and Telegram approval

Add one shared approval command contract. Bind confirmation to the exact proposal hash, task, channel, target, expiry, and one-time nonce. Add negative tests for stale, replayed, expired, cross-owner, changed-target, wrong-channel, and missing-code requests.

### M3.6 Checkpointed promotion and image delivery

Promote only the tested image-generation capability. Create a rollback checkpoint. Execute one approved cat-image task. Save the image as a bounded local artifact and deliver it to the owner. Test rollback after a deliberately failed candidate promotion in a disposable profile.

## Milestone 3 exit criteria

Milestone 3 is complete for the first image capability when:

- Ryze can identify that image generation is missing.
- Ryze can prepare a readable owner-facing proposal without editing the live installation.
- The proposal includes an exact hash, provider boundary, permission, delivery target, expiry, and rollback plan.
- The candidate is tested in an isolated workspace.
- The owner can approve from the dashboard and authorized Telegram using the same command contract.
- Missing, stale, replayed, expired, cross-owner, changed-target, and wrong-channel approvals fail closed.
- The approved image skill is promoted through a checkpoint.
- `Create an image of a cat` produces one image artifact through the registered provider recipe.
- The artifact is delivered through the exact owner-approved channel.
- A failed promotion or execution can be blocked and rolled back.
- No raw secret, generated arbitrary code, generic HTTP capability, or unrestricted VM control is introduced.

## Implementation checkpoint — 13 December 2026

The first repository slice is implemented on `feature/stage3-governed-promotion`.

`server/selfModification.ts` now provides an owner-scoped image proposal with a canonical SHA-256 hash, fixed provider recipe, allowlisted SVG output, bounded prompt and size, approved workspace paths, permission declaration, attempt/time/cost limits, and stop conditions. The proposal is stored in SQLite through `ryze_self_modification_proposals`. Existing installations receive the additive table through the compatibility initializer.

The same module provides a one-time approval record. Its verifier binds the exact proposal ID, proposal hash, goal, channel, delivery target, nonce, and confirmation code. The code is not stored in plaintext. Wrong task bindings, wrong codes, stale proposals, expired approvals, cross-owner approvals, wrong channels, and replayed approvals fail closed. Consuming the approval moves the proposal to `owner_approved` and execution requires that exact consumed approval.

The first bounded capability is `local-bounded-svg-v1`. It creates a real image artifact without generic HTTP, generated code execution, shell access, raw credentials, or arbitrary filesystem access. The artifact is saved through the existing owner-scoped file store. Natural requests matching `create an image of ...` now create a tested proposal and leave the task waiting for the owner approval route.

Internal evidence passed: 9 focused tests covering proposal policy, stable hashing, forbidden paths and markers, exact task binding, wrong-code rejection, one-time replay rejection, owner-scoped persistence, approved execution, and artifact delivery. `pnpm check` passed.

This checkpoint was not the final Milestone 3 exit. At the time of this original checkpoint, the local SVG recipe was provider-free and full isolated source snapshots, exact diff presentation, repair retries, installed-build dashboard testing, and live owner delivery were pending. Later Windows/dashboard acceptance and governed Telegram image deliveries are recorded in [`current-stage-handoff.md`](./current-stage-handoff.md). The real external-provider and governed OpenCode self-evolution work remains pending.

## Clock and approved-work wake checkpoint — 13 December 2026

Ryze now has an application-native clock snapshot through `server/ryzeWakeLoop.ts`. It exposes the current epoch, ISO timestamp, local date, local time, timezone offset, and weekday through the protected `ryze.clock` procedure.

The same module starts a five-second wake cycle with the application. Each cycle checks durable self-modification proposals and can claim only the explicit `owner_approved` state for the registered image capability. It cannot create a task, approve a task, widen a proposal, select a new provider, or execute generic pending work. A process-local guard prevents overlapping wake executions. Server shutdown stops the loop.

The wake path is tested against a temporary SQLite profile. An approved image proposal was consumed, discovered by the wake worker without another prompt, executed, and marked delivered. The wake loop therefore provides unattended continuation only after the owner approval already exists. It does not constitute consciousness, independent intent, or blanket autonomy.
