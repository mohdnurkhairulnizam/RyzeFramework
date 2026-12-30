# Consultation Request: Diagnose and Fix Ryze KoboldCpp Benchmark Failures

You are consulting on the Ryze Framework repository. Please inspect the actual code and tests before proposing changes.

## Repository and exact revision

Repository:

```text
https://github.com/mohdnurkhairulnizam/RyzeFramework.git
```

Branch:

```text
feature/stage3-koboldcpp-hybrid
```

Current remote HEAD:

```text
50c2dc41246fe36b0a36d9c46c8b8e677ed81f53
```

Clone and inspect this exact branch/commit:

```bash
git clone --branch feature/stage3-koboldcpp-hybrid https://github.com/mohdnurkhairulnizam/RyzeFramework.git
cd RyzeFramework
git checkout 50c2dc41246fe36b0a36d9c46c8b8e677ed81f53
```

Do not use `main`, an older commit, or cached build artifacts. Do not rewrite shared history. Any proposed fix must be tested and committed to `feature/stage3-koboldcpp-hybrid`.

## Goal

Make the KoboldCpp local benchmark produce a reliable, understandable result for the active Qwen2.5 model:

```text
zkkdinx_Qwen2.5-1.5B-Instruct-Q4__qwen2.5-1.5b-instruct-q4_k_m
```

The goal is not to falsely mark a weak model as verified. The goal is to determine whether the benchmark task, request construction, response parsing, or model output is responsible, and then fix the real issue. A genuine quality failure must remain a failure, but the dashboard must explain it clearly enough to diagnose.

A successful end state is one of:

1. The benchmark task is corrected and the model produces `SUCCESS · verified`; or
2. The model genuinely cannot satisfy the benchmark, and the dashboard exposes the actual output/diagnostic needed to explain why; or
3. The benchmark is redesigned so its objective checks are fair, technically valid, and clearly distinguish model-quality failure from transport/runtime failure.

Do not solve this by blindly increasing timeouts or by accepting arbitrary prose as a correct exact answer.

## Windows owner evidence

The active local runtime is KoboldCpp on CPU-only Windows, loopback port 5001. The model is shown by Ryze as Active and compatible.

A direct PowerShell inference request succeeded:

```text
HTTP status: 200
Elapsed seconds: 17.71
Model: koboldcpp/zkkdinx_Qwen2.5-1.5B-Instruct-Q4__qwen2.5-1.5b-instruct-q4_k_m
finish_reason: stop
Response content: RYZE-PROMPT-TEST-OK
No <think> block
```

The direct request used:

```json
{
  "model": "koboldcpp",
  "temperature": 0,
  "max_tokens": 32,
  "stream": false,
  "chat_template_kwargs": {
    "enable_thinking": false
  },
  "messages": [
    {
      "role": "system",
      "content": "Follow the user instruction exactly. Do not call tools."
    },
    {
      "role": "user",
      "content": "Reply with exactly this text and nothing else: RYZE-PROMPT-TEST-OK"
    }
  ]
}
```

This proves that the model/runtime can perform a short exact-string instruction under at least one non-streaming direct request.

## Benchmark implementation currently in the repository

Relevant files:

```text
server/localAiBenchmark.ts
server/localAiBenchmark.test.ts
server/localAiControl.ts
server/localAiStore.ts
client/src/components/LocalAiControlCenter.tsx
docs/project-memory.md
```

The benchmark is a deterministic serial ten-task SSE suite. The production request currently uses:

```text
model: koboldcpp
temperature: 0
stream: true
stream_options.include_usage: true
max_tokens: 64
chat_template_kwargs.enable_thinking: false
per-request timeout: 120 seconds
total timeout: 600 seconds
```

The system message is:

```text
Follow the user request exactly. Do not call tools. Keep the answer within the requested format and length.
```

The instruction-following task is currently:

```text
Reply with exactly this code and nothing else: BLUE-ORBIT-17
```

The evaluator currently:

1. Removes a bounded `<think>...</think>` block.
2. Trims the result.
3. Accepts exactly `BLUE-ORBIT-17`.
4. Also accepts exactly that value inside one Markdown code fence.
5. Rejects ordinary prose, prefixes, suffixes, or altered content.

The current evaluator reason is:

```text
Visible output did not contain only the required code after removing a bounded reasoning block and Markdown code fence wrapper.
```

Raw model output is intentionally not persisted; only a SHA-256 digest and evaluator result are stored. This may be insufficient for diagnosing the remaining issue.

## Benchmark history and attempted fixes

### 1. Original timeout problem

Early runs were cancelled because CPU generation took approximately 17 seconds even for a short response. The benchmark had a short per-request timeout and excessive output allowance.

Fix attempted:

- Reduced default output budget to 64 tokens.
- Increased per-request timeout to 120 seconds.
- Increased total timeout to 600 seconds.
- Kept runner ceilings bounded at 180 seconds/request and 900 seconds total.

Result: timeout failures changed into completed `quality_check_failed` runs. This fix worked for the timeout problem but did not fix quality failures.

### 2. Reasoning/no-thinking request fix

The benchmark initially omitted:

```json
"chat_template_kwargs": {
  "enable_thinking": false
}
```

This was added because earlier Qwen3 tests returned a `<think>` response and exhausted the output budget. Regression tests were added.

Result: benchmark still failed quality checks.

### 3. Failed benchmark evidence was discarded

Non-successful benchmark results were initially rejected before insertion, so the dashboard showed no useful Recent runs history.

Fix attempted:

- Persist failed and cancelled terminal runs as `verified=false`.
- Preserve task rows and failure categories.
- Keep strict all-task validation only for successful runs.

Result: diagnostics became visible.

### 4. Task-specific reasons were discarded

The evidence mapping originally dropped `task.reason`, causing only generic messages such as:

```text
Objective checks did not pass.
```

Fix attempted:

- Preserve each runner task’s `reason` in persisted evidence.
- Render up to three failed task IDs and reasons in Recent runs.

Result: task-specific reasons became visible.

### 5. Markdown fence tolerance

The exact evaluator originally accepted only:

```text
BLUE-ORBIT-17
```

It was changed to also accept:

````text
```
BLUE-ORBIT-17
```
````

while still rejecting prose.

Result: no improvement.

### 6. Reasoning-block tolerance

The evaluator was then changed to remove a bounded:

```text
<think>...</think>
```

block before applying the exact visible-answer check. It still rejects ordinary prose.

Result: no improvement.

The newest package was actually applied and new benchmark rows were created, because the dashboard wording changed to the new “Visible output…” message.

## Latest owner evidence

Newest run:

```text
localbench_9abe3fb5f6d142f0ada2f66603566035
FAILED · not verified · 30/12/2026, 14:02:01
Failure category: quality_check_failed

instruction_following: Visible output did not contain only the required code after removing a bounded reasoning block and Markdown code fence wrapper.
summarisation: The summary retained 2 of 3 required facts.
error_explanation: Explanation met 1 of 2 deterministic phrase checks.
```

Previous new run:

```text
localbench_6091495221ef488d9a4f5a02f25d3397
FAILED · not verified · 30/12/2026, 13:32:46
Failure category: quality_check_failed

instruction_following: Visible output did not contain only the required code after removing a bounded reasoning block and Markdown code fence wrapper.
summarisation: The summary retained 2 of 3 required facts.
error_explanation: Explanation met 1 of 2 deterministic phrase checks.
```

Older runs:

```text
localbench_e5fe285348a7430bb403e91cac28b602
instruction_following: Output did not contain only the required code, with or without a Markdown code fence wrapper.

localbench_03de6be2c6a54b7f98b80dc44fc151d3
instruction_following: Output did not exactly match the required code.
```

The same three quality tasks fail repeatedly:

```text
instruction_following
summarisation
error_explanation
```

The timeout run is historical and separate:

```text
localbench_a6b64309fcbf4a889b435676bd240805
CANCELLED · not verified · Failure category: timeout
```

## Questions for consultation

Please inspect the repository and answer these questions with code-level evidence:

1. Why does the direct non-streaming exact-string request pass while the benchmark’s streaming request fails the exact-string task?
2. Is the difference caused by streaming/SSE parsing, request payload differences, chat-template behavior, `max_tokens`, system prompt wording, `stream_options`, stop sequences, or actual model output?
3. Is `chat_template_kwargs.enable_thinking=false` being honored by KoboldCpp for the streaming request?
4. Could the benchmark’s SSE parser be concatenating metadata, reasoning, or multiple content fragments incorrectly?
5. Could the benchmark evaluator be checking the wrong response field or an output that includes hidden/visible reasoning differently from the direct request?
6. What is the safest way to expose a privacy-bounded diagnostic preview or structured output classification so the owner can see what the model actually returned without storing arbitrary sensitive content?
7. Should the instruction-following task use a task-specific stop sequence, non-streaming mode, lower token budget, or a different prompt? Explain why and test it.
8. Should the benchmark use one request mode consistently with the actual production inference path?
9. Are the summarisation and error_explanation failures expected limitations of a 1.5B quantized model, or are their prompts/rubrics also flawed?
10. What exact regression tests should be added to prove the fix and prevent masking real model-quality failures?

## Required engineering standard

Do not:

- claim the model passed without a fresh `SUCCESS · verified` run;
- accept arbitrary prose merely to make the task pass;
- delete failed benchmark evidence;
- hide task failures behind a generic message;
- solve this only by increasing timeouts;
- use an older commit or package;
- push to `main`;
- rewrite shared history.

Do:

- inspect and reproduce the request path with injected tests;
- compare streaming and non-streaming payloads;
- preserve clear failure categories;
- add focused regression tests;
- run `pnpm vitest run server/localAiBenchmark.test.ts`;
- run `pnpm check`, `pnpm build`, and `git diff --check`;
- commit changes to `feature/stage3-koboldcpp-hybrid`;
- report the exact commit and explain what evidence supports the conclusion.

## Current honest status

Activation and direct local inference are working. The runtime is not proven broken. Benchmark execution now completes, but the Qwen2.5 1.5B model repeatedly fails three deterministic quality checks. The exact instruction-following output is not currently visible, so the next high-value step is to compare the actual streaming response content with the direct response and improve bounded diagnostics before changing the rubric again.
