/**
 * Deterministic natural-language routing for questions about Ryze's own
 * capabilities. The owner never needs to name an internal tool.
 *
 * This intentionally recognises only *meta* questions about what Ryze can do.
 * Ordinary task requests ("can you make me an image?", "open my browser and ...")
 * are NOT matched and continue to the normal conversational runtime.
 */
export const CAPABILITY_TOPICS = ["general", "changes", "upgrades", "skills", "browser", "files", "accounts", "approval", "missing", "tools"] as const;
export type CapabilityTopic = (typeof CAPABILITY_TOPICS)[number];

export type CapabilityIntent = { isCapabilityQuestion: true; topic: CapabilityTopic; subject?: string };

const RULES: Array<{ topic: CapabilityTopic; pattern: RegExp }> = [
  { topic: "changes", pattern: /\b(what|anything)\b[^.?!]{0,40}\bchang(e|ed|es)\b[^.?!]{0,30}\b(since|from)\b[^.?!]{0,30}\b(last|previous|online)\b/i },
  { topic: "changes", pattern: /\bsince (last|your last|we last)\b[^.?!]{0,20}\b(session|online|talked|spoke|chatted|time)\b/i },
  { topic: "changes", pattern: /\b(since|from) (last|the last) (you|ryze) (were |was )?online\b/i },
  { topic: "changes", pattern: /\b(apa|apa yang|adakah)\b[^.?!]{0,30}\bberubah\b/i },
  { topic: "upgrades", pattern: /\b(any|what|which)\b[^.?!]{0,20}\b(upgrade|upgrades|update|updates)\b/i },
  { topic: "upgrades", pattern: /\bwhat (upgrades|updates|new (features|tools))\b[^.?!]{0,30}\b(installed|have|since)\b/i },
  { topic: "upgrades", pattern: /\b(new|latest) (version|build|release)\b[^.?!]{0,30}\b(installed|running)\b/i },
  { topic: "upgrades", pattern: /\b(ada|any)\b[^.?!]{0,15}\b(upgrade|kemaskini)\b/i },
  { topic: "skills", pattern: /\b(which|what) (skills?|adapters?)\b[^.?!]{0,20}\b(loaded|active|installed|available)\b/i },
  { topic: "skills", pattern: /\bskills?\b[^.?!]{0,15}\b(loaded|aktif|dimuat)\b/i },
  { topic: "skills", pattern: /\b(skill|skills) apa\b[^.?!]{0,20}\b(ada|dimuat|aktif)\b/i },
  { topic: "browser", pattern: /\bcan you (access|control|manage)\b[^.?!]{0,10}\bmy (browser|chrome|computer|desktop|screen|laptop)\b/i },
  { topic: "browser", pattern: /\b(browser|desktop|computer) (control|automation)\b[^.?!]{0,20}\b(you|ryze)?\b[^.?!]{0,10}\b(have|can|support)\b/i },
  { topic: "browser", pattern: /\b(boleh|can you|awak boleh)\b[^.?!]{0,10}\b(control|kawal|akses)\b[^.?!]{0,10}\b(browser|komputer)\b/i },
  { topic: "files", pattern: /\bcan you (manage|access|read|organi[sz]e)\b[^.?!]{0,10}\bmy (files|documents|folders)\b/i },
  { topic: "accounts", pattern: /\bcan you (access|use|manage|connect to|work with)\b[^.?!]{0,10}\bmy (accounts?|email|gmail|calendar|google|github|drive|social)\b/i },
  { topic: "accounts", pattern: /\bconnected accounts?\b/i },
  { topic: "approval", pattern: /\bwithout\b[^.?!]{0,15}\b(additional |extra |further )?(approval|permission|asking)\b/i },
  { topic: "approval", pattern: /\bwhat can you do (automatically|on your own|by yourself|without)\b/i },
  { topic: "missing", pattern: /\bwhy\b[^.?!]{0,10}\b(is|are|am)\b[^.?!]{0,30}\b(unavailable|not available|disabled|not working|off|missing|tidak boleh)\b/i },
  { topic: "missing", pattern: /\bwhy (can'?t|can not|cannot) you\b/i },
  { topic: "missing", pattern: /\b(capabilities|skills?|features?|tools?)\b[^.?!]{0,20}\bneed(s|ed)?\b[^.?!]{0,10}\b(configuration|configuring|setup|set up|owner)\b/i },
  { topic: "missing", pattern: /\bwhat (needs?|requires?)\b[^.?!]{0,10}\b(configuration|setup|set up|owner action)\b/i },
  { topic: "missing", pattern: /\bwhat\b[^.?!]{0,10}\b(configuration|setup)\b[^.?!]{0,10}\b(need|required)\b/i },
  { topic: "tools", pattern: /\b(what|which|list)\b[^.?!]{0,10}\b(tools?|toolset)\b[^.?!]{0,20}\b(have|do you|you have|currently|registered)\b/i },
  { topic: "tools", pattern: /\btoolset\b/i },
  { topic: "general", pattern: /\b(what|apa)\b[^.?!]{0,20}\b(can|boleh)\b[^.?!]{0,20}\b(you|awak|ryze)\b[^.?!]{0,20}\b(do|buat|handle|lakukan)\b[^.?!]{0,20}[.?!]*$/i },
  { topic: "general", pattern: /^show me (what you can do|your capabilities|your tools|what you have)\b[.?!]*$/i },
  { topic: "general", pattern: /^(what can you do|what do you have|what are your capabilities)\b[.?!]*$/i },
  { topic: "general", pattern: /\b(self[- ]?assess|assess yourself|runtime self[- ]?assessment|inspect your capabilities|inspect what you can do|test your tools)\b/i },
  { topic: "general", pattern: /\bare you aware (of )?(what|of your)\b/i },
  { topic: "general", pattern: /\b(know|tahu)\b[^.?!]{0,10}\b(what you can do|apa awak boleh)\b/i },
  { topic: "general", pattern: /\bwhat (are|r) (you|u) (able to|capable of)\b/i },
  { topic: "general", pattern: /\b(your|awak punya) (capabilities|abilities|kemampuan|keupayaan)\b[^.?!]{0,20}\b(what|are|apa|tahu|aware|check|inspect)\b/i },
  { topic: "general", pattern: /\b(check|inspect|list)\b[^.?!]{0,10}\b(your|all) (capabilities|abilities|skills)\b/i },
];

const SUBJECT_KEYWORDS: Array<{ subject: string; pattern: RegExp }> = [
  { subject: "image generation", pattern: /\b(image|images|gambar|picture|draw|photo)\b/i },
  { subject: "browser", pattern: /\b(browser|web|internet|browse|chrome|website|page)\b/i },
  { subject: "weather", pattern: /\b(weather|cuaca|forecast)\b/i },
  { subject: "files", pattern: /\b(files?|documents?|folders?|fail)\b/i },
  { subject: "memory", pattern: /\b(memory|memori|remember|ingat)\b/i },
  { subject: "telegram", pattern: /\b(telegram|messaging|messages?)\b/i },
  { subject: "email", pattern: /\b(e-?mail|gmail)\b/i },
  { subject: "github", pattern: /\b(github|repository|repo)\b/i },
  { subject: "shell", pattern: /\b(shell|command|terminal|exec)\b/i },
  { subject: "self-improvement", pattern: /\b(self[- ]?(modif|improv)|modify yourself|ubah diri)\b/i },
  { subject: "desktop control", pattern: /\b(desktop|computer control|mouse|keyboard)\b/i },
];

export function detectCapabilityQuestion(text: string): CapabilityIntent | null {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized || normalized.length > 400) return null;
  if (normalized.startsWith("/")) return null;
  for (const rule of RULES) {
    if (rule.pattern.test(normalized)) {
      const subject = SUBJECT_KEYWORDS.find(item => item.pattern.test(normalized))?.subject;
      return { isCapabilityQuestion: true, topic: rule.topic, subject };
    }
  }
  return null;
}
