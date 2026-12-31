

## Layered provider architecture: KoboldCpp is the final fallback — 31 December 2026

The owner clarified the target routing architecture: FreeLLMAPI is only the current primary provider, and future AI-model providers may be added as layers above the local runtime. KoboldCpp must remain the final local model fallback whenever no higher provider can complete, regardless of whether that provider is unavailable, unauthorized, not configured, invalid, or otherwise failed. The current hybrid router therefore prefers a successful FreeLLMAPI completion and otherwise attempts KoboldCpp, while preserving explicit actual-provider attribution. Future provider additions should preserve this last-resort KoboldCpp role rather than introduce a provider-specific fallback gate.
