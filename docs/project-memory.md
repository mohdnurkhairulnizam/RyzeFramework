

## KoboldCpp fallback now covers every primary-provider failure — 31 December 2026

The owner requested that dashboard hybrid text testing use KoboldCpp as backup whenever the primary online provider cannot complete, rather than requiring a specific FreeLLMAPI `unavailable` classification. The hybrid router now tries KoboldCpp after primary health states `unavailable`, `unauthorized`, `invalid_response`, or `not_configured`, and after any primary completion exception, while still preferring a healthy successful FreeLLMAPI completion. Existing route-event storage keeps the compatibility-safe `primary_unavailable` reason to mean that the primary did not complete; provider attribution remains explicit. KoboldCpp health and completion failures still surface as failures. Focused provider/router/route-event/benchmark tests, 55 total, plus TypeScript validation and diff checks passed. Benchmark scoring was unchanged.
