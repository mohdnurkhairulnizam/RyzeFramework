export type TimerIntent = {
  when: { after: string } | { at: string };
  prompt: string;
  dueAt: Date;
};

const MAX_TIMER_PROMPT = 5000;
const MAX_TIMER_DELAY = 30 * 24 * 60 * 60 * 1000;
const DELAY = /(\d+)\s*(seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h|days?|d)/i;
const DELAY_SOURCE = String.raw`[0-9]+\s*(?:seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h|days?|d)`;
const CLOCK = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i;

function localDateAt(now: Date, hour: number, minute: number, meridiem?: string) {
  let h = hour;
  if (meridiem) {
    const lower = meridiem.toLowerCase();
    if (h < 1 || h > 12) return null;
    h = lower === "pm" ? (h === 12 ? 12 : h + 12) : (h === 12 ? 0 : h);
  } else if (h > 23) return null;
  if (minute > 59) return null;
  const result = new Date(now);
  result.setHours(h, minute, 0, 0);
  return result;
}

function parseClock(value: string, now: Date, tomorrow: boolean) {
  const match = value.match(CLOCK);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = match[2] ? Number(match[2]) : 0;
  const result = localDateAt(now, hour, minute, match[3]);
  if (!result) return null;
  if (tomorrow || result.getTime() <= now.getTime()) result.setDate(result.getDate() + 1);
  return result;
}

function parseDelay(value: string, now: Date): { when: { after: string }; dueAt: Date } | null {
  const duration = value.match(new RegExp(`^(${DELAY_SOURCE})$`, "i"))?.[1]?.match(DELAY);
  if (!duration) return null;
  const count = Number(duration[1]);
  const unit = duration[2]!.toLowerCase();
  const multiplier = unit.startsWith("s") ? 1000 : unit.startsWith("m") ? 60_000 : unit.startsWith("h") ? 3_600_000 : 86_400_000;
  const delayMs = count * multiplier;
  const dueAt = new Date(now.getTime() + delayMs);
  if (!Number.isSafeInteger(delayMs) || delayMs <= 0 || delayMs > MAX_TIMER_DELAY || !Number.isFinite(dueAt.getTime())) return null;
  return { when: { after: duration[0] }, dueAt };
}

function makeDelayIntent(prompt: string, delayText: string, now: Date): TimerIntent | null {
  const cleanedPrompt = prompt.trim();
  if (!cleanedPrompt || cleanedPrompt.length > MAX_TIMER_PROMPT || /\|/.test(cleanedPrompt)) return null;
  const delay = parseDelay(delayText, now);
  return delay ? { ...delay, prompt: cleanedPrompt } : null;
}

/** True only for clearly phrased reminder/scheduling requests; callers should clarify rather than chat. */
export function hasNaturalLanguageTimerIntent(text: string): boolean {
  const value = text.trim().replace(/\s+/g, " ");
  if (value.length < 6 || value.length > 5000) return false;
  return /^(?:please\s+)?(?:remind\s+me\b|set\s+(?:a\s+)?(?:reminder|timer)\b|reminder\s+for\s+me\b)/i.test(value)
    || /^(?:please\s+)?\S.{0,4998}\s+after\s+\d+\s*(?:seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h|days?|d)\b/i.test(value);
}

export function parseNaturalLanguageTimer(text: string, now = new Date()): TimerIntent | null {
  const value = text.trim().replace(/\s+/g, " ");
  if (value.length < 6 || value.length > 5000) return null;

  const genericReminderMatch = value.match(new RegExp(`^(?:please\\s+)?set\\s+(?:a\\s+)?reminder(?:\\s+for\\s+me)?\\s+(?:in|for)\\s+(${DELAY_SOURCE})$`, "i"));
  if (genericReminderMatch) {
    const delay = parseDelay(genericReminderMatch[1]!, now);
    return delay ? { ...delay, prompt: "This is your reminder." } : null;
  }

  const delayFirst = value.match(new RegExp(`^(?:please\\s+)?(?:remind\\s+me|set\\s+(?:a\\s+)?timer)\\s+(?:in|for)\\s+(${DELAY_SOURCE})\\s*(?::|to|that)\\s*(.+)$`, "i"));
  if (delayFirst) return makeDelayIntent(delayFirst[2]!, delayFirst[1]!, now);

  const reminderBeforeDelay = value.match(new RegExp(`^(?:please\\s+)?remind\\s+me\\s+(?:to\\s+)?(.+?)\\s+(?:in|after|for)\\s+(${DELAY_SOURCE})$`, "i"));
  if (reminderBeforeDelay) return makeDelayIntent(reminderBeforeDelay[1]!, reminderBeforeDelay[2]!, now);

  const actionThenAfter = value.match(new RegExp(`^(?:please\\s+)?(.+?)\\s+after\\s+(${DELAY_SOURCE})$`, "i"));
  if (actionThenAfter) return makeDelayIntent(actionThenAfter[1]!, actionThenAfter[2]!, now);

  const absoluteMatch = value.match(/^(?:please\s+)?remind\s+me\s+(tomorrow\s+)?at\s+(.+?)\s+to\s+(.+)$/i);
  if (absoluteMatch) {
    const clockText = absoluteMatch[2]!.trim();
    const prompt = absoluteMatch[3]!.trim();
    if (!prompt || prompt.length > MAX_TIMER_PROMPT || /\|/.test(prompt)) return null;
    const dueAt = parseClock(clockText, now, Boolean(absoluteMatch[1]));
    if (!dueAt || dueAt.getTime() <= now.getTime()) return null;
    return { when: { at: clockText }, prompt, dueAt };
  }
  return null;
}
