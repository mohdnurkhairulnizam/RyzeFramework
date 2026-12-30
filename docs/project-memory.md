

## Instruction-following failure was caused by ambiguous benchmark wording — 31 December 2026

The new bounded diagnostic preview identified the actual output: Qwen2.5 returned a Python code fence, `print("BLUE-ORBIT-17")`, with `finish_reason: stop`. The benchmark prompt said `Reply with exactly this code`, which reasonably allowed the small model to interpret the target as source code rather than literal response text. This was not an SSE, timeout, activation, or reasoning-block problem. The prompt now explicitly requests the literal text, forbids Python/`print()`, and forbids Markdown fences while the evaluator continues to require exactly `BLUE-ORBIT-17` (with only its existing normalization for bounded reasoning/fence wrappers). The same diagnostic run also showed the summarisation output omitted watering and the error explanation omitted the attribute/name detail; those remain separate quality failures.
