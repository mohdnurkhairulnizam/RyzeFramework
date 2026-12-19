export type TimerIntent = {
  when: { after: string } | { at: string };
  prompt: string;
  dueAt: Date;
};

const MAX_TIMER_PROMPT = 5000;
const DELAY = /(\d+)\s*(seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h|days?|d)/i;
const CLOCK = /(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i;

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

export function parseNaturalLanguageTimer(text: string, now = new Date()): TimerIntent | null {
  const value = text.trim().replace(/\s+/g, " ");
  if (value.length < 12 || value.length > 5000) return null;

  const genericReminderMatch = value.match(/^(?:please\s+)?set\s+(?:a\s+)?reminder(?:\s+for\s+me)?\s+(?:in|for)\s+([0-9]+\s*(?:seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h|days?|d))$/i);
  if (genericReminderMatch) {
    const duration = genericReminderMatch[1]!.match(DELAY);
    if (!duration) return null;
    const count = Number(duration[1]);
    const unit = duration[2]!.toLowerCase();
    const multiplier = unit.startsWith("s") ? 1000 : unit.startsWith("m") ? 60_000 : unit.startsWith("h") ? 3_600_000 : 86_400_000;
    const dueAt = new Date(now.getTime() + count * multiplier);
    if (!Number.isSafeInteger(dueAt.getTime()) || dueAt.getTime() <= now.getTime()) return null;
    return { when: { after: duration[0] }, prompt: "This is your reminder.", dueAt };
  }

  const delayMatch = value.match(/^(?:please\s+)?(?:remind\s+me|set\s+(?:a\s+)?timer)\s+(?:in|for)\s+([0-9]+\s*(?:seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h|days?|d))\s*(?::|to|that)\s*(.+)$/i);
  if (delayMatch) {
    const duration = delayMatch[1]!.match(DELAY);
    const prompt = delayMatch[2]!.trim();
    if (!duration || !prompt || prompt.length > MAX_TIMER_PROMPT || /\|/.test(prompt)) return null;
    const count = Number(duration[1]);
    const unit = duration[2]!.toLowerCase();
    const multiplier = unit.startsWith("s") ? 1000 : unit.startsWith("m") ? 60_000 : unit.startsWith("h") ? 3_600_000 : 86_400_000;
    const dueAt = new Date(now.getTime() + count * multiplier);
    if (!Number.isSafeInteger(dueAt.getTime()) || dueAt.getTime() <= now.getTime()) return null;
    return { when: { after: duration[0] }, prompt, dueAt };
  }

  const absoluteMatch = value.match(/^(?:please\s+)?remind\s+me\s+(tomorrow\s+)?at\s+(.+?)\s+to\s+(.+)$/i);
  if (absoluteMatch) {
    const clockText = absoluteMatch[2]!.trim();
    const prompt = absoluteMatch[3]!.trim();
    if (!CLOCK.test(clockText) || !prompt || prompt.length > MAX_TIMER_PROMPT || /\|/.test(prompt)) return null;
    const dueAt = parseClock(clockText, now, Boolean(absoluteMatch[1]));
    if (!dueAt || dueAt.getTime() <= now.getTime()) return null;
    return { when: { at: clockText }, prompt, dueAt };
  }
  return null;
}
