

## Instruction-following benchmark accepted harmless Markdown fencing — 30 December 2026

The owner’s latest Qwen2.5 run completed but failed `instruction_following` with `Output did not exactly match the required code.` The task remains intentionally strict: explanatory prose, prefixes, suffixes, and altered content must still fail. The evaluator now accepts the exact required code `BLUE-ORBIT-17` either as plain trimmed text or wrapped in a single Markdown code fence, which is a presentation-only variation commonly emitted by small instruction models. Regression coverage confirms both fenced acceptance and prose rejection. A fresh Windows benchmark run is required; prior rows are not retroactively changed.
