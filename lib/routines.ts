/**
 * Five-field cron parsing and schedule matching for Bot Mode routines.
 * Fields: minute hour day-of-month month day-of-week (0-7, Sunday = 0 or 7).
 */

export interface ParsedCron {
  minutes: Set<number>;
  hours: Set<number>;
  daysOfMonth: Set<number>;
  months: Set<number>;
  daysOfWeek: Set<number>;
  domRestricted: boolean;
  dowRestricted: boolean;
}

const FIELD_BOUNDS: [number, number][] = [
  [0, 59],
  [0, 23],
  [1, 31],
  [1, 12],
  [0, 7],
];

function parseField(raw: string, min: number, max: number, label: string): { values: Set<number>; restricted: boolean } {
  const values = new Set<number>();
  const text = raw.trim();
  if (!text) throw new Error(`Cron ${label} field is empty.`);
  for (const part of text.split(",")) {
    const piece = part.trim();
    if (!piece) throw new Error(`Cron ${label} field "${raw}" has an empty entry.`);
    const [rangePart, stepPart] = piece.split("/");
    if (piece.split("/").length > 2) throw new Error(`Cron ${label} field "${raw}" is invalid.`);
    let step = 1;
    if (stepPart !== undefined) {
      if (!/^\d+$/.test(stepPart)) throw new Error(`Cron ${label} field "${raw}" has an invalid step.`);
      step = Number(stepPart);
      if (step < 1) throw new Error(`Cron ${label} field "${raw}" has an invalid step.`);
    }
    let start: number;
    let end: number;
    if (rangePart === "*") {
      start = min;
      end = max;
    } else if (rangePart.includes("-")) {
      const bounds = rangePart.split("-");
      if (bounds.length !== 2 || !/^\d+$/.test(bounds[0]) || !/^\d+$/.test(bounds[1])) {
        throw new Error(`Cron ${label} field "${raw}" is invalid.`);
      }
      start = Number(bounds[0]);
      end = Number(bounds[1]);
    } else if (/^\d+$/.test(rangePart)) {
      start = Number(rangePart);
      end = stepPart === undefined ? start : max;
    } else {
      throw new Error(`Cron ${label} field "${raw}" is invalid.`);
    }
    if (start < min || end > max || start > end) {
      throw new Error(`Cron ${label} field "${raw}" is out of range (${min}-${max}).`);
    }
    for (let value = start; value <= end; value += step) {
      values.add(label === "day-of-week" && value === 7 ? 0 : value);
    }
  }
  return { values, restricted: text !== "*" };
}

export function parseCron(expression: string): ParsedCron {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) {
    throw new Error("Cron must have five fields: minute hour day-of-month month day-of-week.");
  }
  const labels = ["minute", "hour", "day-of-month", "month", "day-of-week"];
  const parsed = fields.map((field, index) => parseField(field, FIELD_BOUNDS[index][0], FIELD_BOUNDS[index][1], labels[index]));
  return {
    minutes: parsed[0].values,
    hours: parsed[1].values,
    daysOfMonth: parsed[2].values,
    months: parsed[3].values,
    daysOfWeek: parsed[4].values,
    domRestricted: parsed[2].restricted,
    dowRestricted: parsed[4].restricted,
  };
}

export function validateTimezone(timezone: string): string {
  const zone = timezone.trim() || "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone }).format(0);
  } catch {
    throw new Error(`Unknown time zone: ${zone}`);
  }
  return zone;
}

interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekday: number;
}

const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function partsInZone(ms: number, timeZone: string): ZonedParts {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    weekday: "short",
  });
  const parts: Record<string, string> = {};
  for (const part of formatter.formatToParts(new Date(ms))) {
    if (part.type !== "literal") parts[part.type] = part.value;
  }
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    weekday: WEEKDAYS[parts.weekday] ?? 0,
  };
}

function matchesCron(cron: ParsedCron, parts: ZonedParts): boolean {
  if (!cron.minutes.has(parts.minute) || !cron.hours.has(parts.hour) || !cron.months.has(parts.month)) {
    return false;
  }
  const domMatch = cron.daysOfMonth.has(parts.day);
  const dowMatch = cron.daysOfWeek.has(parts.weekday);
  if (cron.domRestricted && cron.dowRestricted) return domMatch || dowMatch;
  if (cron.domRestricted) return domMatch;
  if (cron.dowRestricted) return dowMatch;
  return true;
}

/** Return the next matching minute boundary strictly after `afterMs`, or null if none within a year. */
export function nextCronRun(expression: string, timezone: string, afterMs: number): number | null {
  const cron = parseCron(expression);
  const zone = validateTimezone(timezone);
  const start = Math.floor(afterMs / 60_000) * 60_000 + 60_000;
  const limit = 60 * 24 * 368;
  for (let index = 0; index < limit; index += 1) {
    const candidate = start + index * 60_000;
    if (matchesCron(cron, partsInZone(candidate, zone))) return candidate;
  }
  return null;
}

export function zonedDateKey(ms: number, timezone: string): string {
  const parts = partsInZone(ms, validateTimezone(timezone));
  return `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}

export function zonedDateTimeParts(ms: number, timezone: string): ZonedParts {
  return partsInZone(ms, validateTimezone(timezone));
}

/** Does a `briefDays` setting ("weekdays", "daily", "mon,wed,fri", "mon-fri") include this weekday? */
export function briefDayMatches(briefDays: string, weekday: number): boolean {
  const text = briefDays.trim().toLowerCase();
  if (text === "daily" || text === "every day" || text === "everyday" || text === "*") return true;
  if (text === "weekdays") return weekday >= 1 && weekday <= 5;
  if (text === "weekends") return weekday === 0 || weekday === 6;
  const names: Record<string, number> = {
    sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2,
    wed: 3, wednesday: 3, thu: 4, thur: 4, thurs: 4, thursday: 4,
    fri: 5, friday: 5, sat: 6, saturday: 6,
  };
  const resolve = (token: string): number | null => {
    if (/^\d$/.test(token)) return Number(token) % 7;
    return names[token] ?? null;
  };
  for (const rawPart of text.split(",")) {
    const part = rawPart.trim();
    if (!part) continue;
    const range = part.split("-");
    if (range.length === 2) {
      const start = resolve(range[0].trim());
      const end = resolve(range[1].trim());
      if (start === null || end === null) continue;
      if (start <= end ? weekday >= start && weekday <= end : weekday >= start || weekday <= end) return true;
    } else {
      const value = resolve(part);
      if (value === weekday) return true;
    }
  }
  return false;
}
