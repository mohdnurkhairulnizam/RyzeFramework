

## FreeLLMAPI hybrid test failed because the model catalog exceeded the health JSON limit — 31 December 2026

Owner PowerShell evidence against `http://127.0.0.1:31415/v1/models` returned HTTP 200, `application/json`, 115,586 bytes, 254 entries in `data`, and valid JSON. Source tracing found the shared provider JSON reader rejected responses above 64 KiB, so FreeLLMAPI health became `invalid_response` before the hybrid prompt was sent; KoboldCpp fallback was correctly skipped by the strict router policy. The provider now uses a separate 512 KiB bound for model-catalog health responses while keeping the 64 KiB chat JSON bound unchanged. Regression coverage accepts a valid catalog larger than 64 KiB. The API key was visible in the owner’s pasted terminal output and must be rotated; it is not stored in project memory.
