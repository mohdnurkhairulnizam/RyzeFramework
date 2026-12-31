// Existing governance suites verify strict per-call confirmation. Owner Direct
// Mode is on by default in production (see server/ownerDirectMode.ts); tests
// opt into it explicitly with vi.stubEnv("RYZE_OWNER_DIRECT_MODE", "1").
process.env.RYZE_OWNER_DIRECT_MODE = process.env.RYZE_OWNER_DIRECT_MODE ?? "0";
