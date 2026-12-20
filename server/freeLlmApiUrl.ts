const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

export function normalizeFreeLlmApiBaseUrl(raw: string) {
  let url: URL;
  try { url = new URL(raw.trim()); }
  catch { throw new Error("Enter a complete FreeLLMAPI base URL."); }
  const loopback = LOOPBACK_HOSTS.has(url.hostname.toLowerCase());
  if (url.username || url.password || url.search || url.hash || (url.protocol !== "https:" && !(url.protocol === "http:" && loopback))) {
    throw new Error("Use HTTPS for hosted gateways; HTTP is allowed only for a loopback gateway; URL credentials, queries, and fragments are not allowed.");
  }
  let pathname = url.pathname.replace(/\/+$/, "");
  if (loopback && pathname === "") pathname = "/v1";
  url.pathname = pathname;
  return url.toString().replace(/\/+$/, "");
}
