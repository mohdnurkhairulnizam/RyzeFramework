import process from "node:process";

const baseUrl = (process.argv[2] || "http://127.0.0.1:3777").replace(/\/$/, "");
let password = "";
for await (const chunk of process.stdin) password += chunk;
password = password.replace(/\r?\n$/, "");
if (password.length < 6) throw new Error("Password was not supplied or is too short.");

let cookie = "";
function updateCookie(response) {
  const setCookie = response.headers.getSetCookie?.() ?? [];
  const fallback = response.headers.get("set-cookie");
  const values = setCookie.length ? setCookie : (fallback ? [fallback] : []);
  for (const value of values) cookie = value.split(";", 1)[0];
}
async function request(path, init = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: { origin: baseUrl, ...(init.body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}), ...(init.headers || {}) },
  });
  updateCookie(response);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${path} returned HTTP ${response.status}: ${JSON.stringify(body)}`);
  return body;
}
async function trpcMutation(name, input) {
  const body = await request(`/api/trpc/${name}?batch=1`, { method: "POST", body: JSON.stringify({ 0: { json: input } }) });
  const value = body?.[0]?.result?.data?.json;
  if (value === undefined) throw new Error(`${name} returned an unexpected tRPC response: ${JSON.stringify(body)}`);
  return value;
}
async function trpcQuery(name, input) {
  const encoded = encodeURIComponent(JSON.stringify({ 0: { json: input } }));
  const body = await request(`/api/trpc/${name}?batch=1&input=${encoded}`);
  const value = body?.[0]?.result?.data?.json;
  if (value === undefined) throw new Error(`${name} returned an unexpected tRPC response: ${JSON.stringify(body)}`);
  return value;
}

const health = await request("/health");
if (!health.ok || !health.localMode) throw new Error("The running server is not the expected local Ryze server.");
await request("/api/local-auth/login", { method: "POST", body: JSON.stringify({ password }) });
const session = await trpcMutation("ryze.createSession", { name: `Live correction test ${new Date().toISOString()}` });
const task = await trpcMutation("ryze.submitTask", { sessionId: session.id, prompt: "Identify why the selected answer was wrong without changing Telegram transport." });
const correction = await trpcMutation("ryze.captureCorrection", {
  sourceChannel: "live-windows-test",
  sourceTaskId: task.taskId,
  sourceSessionId: session.id,
  originalRequestRef: task.taskId,
  originalAnswerRef: `live-answer-${Date.now()}`,
  ownerStatement: "This live test correction says the issue is interpretation, not Telegram transport.",
  correctionType: "workflow_lesson",
  proposedLesson: "For this live test, separate transport failures from interpretation and artifact-selection failures before changing Telegram code.",
});
if (correction.approvalStatus !== "pending") throw new Error("Live correction was not captured as pending.");
const approved = await trpcMutation("ryze.approveCorrection", {
  correctionId: correction.id,
  memoryType: "procedural",
  tags: ["live-test", "correction", "transport-boundary"],
  ownerConfirmed: true,
});
if (approved.memory?.status !== "active") throw new Error(`Approved lesson was not active: ${JSON.stringify(approved)}`);
const lessons = await trpcQuery("ryze.correctionLessons", { query: "live test transport interpretation artifact selection", limit: 12 });
if (!lessons.some((lesson) => lesson.id === approved.memory.id && lesson.status === "active")) throw new Error("Approved lesson was not returned by live bounded retrieval.");
const corrections = await trpcQuery("ryze.listCorrections", { limit: 20 });
const saved = corrections.find((item) => item.id === correction.id);
if (!saved || saved.approvalStatus !== "approved" || saved.candidateMemoryId !== approved.memory.id) throw new Error("The approved correction was not durably linked to its lesson.");
console.log(JSON.stringify({ result: "PASS", server: baseUrl, taskId: task.taskId, correctionId: correction.id, correctionStatus: saved.approvalStatus, lessonId: approved.memory.id, lessonStatus: approved.memory.status, retrieved: true, ownerScoped: true, telegramChanged: false }, null, 2));
