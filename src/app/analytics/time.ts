/**
 * Days and months always follow German time. Otherwise the winner of a month would depend on
 * the time zone of the browser that happens to do the evaluation.
 */
const ZONE = 'Europe/Berlin';

const parts = new Intl.DateTimeFormat('en-CA', {
  timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

function local(unix: number): Record<string, string> {
  return Object.fromEntries(parts.formatToParts(unix * 1000).map((p) => [p.type, p.value]));
}

/** "2027-01-31" */
export function dayOf(unix: number): string {
  const { year, month, day } = local(unix);
  return `${year}-${month}-${day}`;
}

/** "2027-01" */
export const monthOf = (unix: number): string => dayOf(unix).slice(0, 7);

/** Start of a day or month as Unix time */
export function startOf(key: string): number {
  const [year, month, day = 1] = key.split('-').map(Number);
  const asUtc = Date.UTC(year!, month! - 1, day) / 1000;
  // Two steps, because the offset to UTC can change between the guess and the result when the clocks change.
  let guess = asUtc;
  for (let i = 0; i < 2; i++) guess = asUtc - offset(guess);
  return guess;
}

function offset(unix: number): number {
  const p = local(unix);
  return Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour!, +p.minute!, +p.second!) / 1000 - Math.floor(unix);
}

export function shiftMonth(month: string, by: number): string {
  const [year, m] = month.split('-').map(Number);
  return new Date(Date.UTC(year!, m! - 1 + by, 1)).toISOString().slice(0, 7);
}

export interface Range {
  /** inclusive */
  from: number;
  /** exclusive */
  to: number;
}

export const monthRange = (month: string): Range => ({ from: startOf(month), to: startOf(shiftMonth(month, 1)) });

const DAY_S = 86_400;

/** The last days including today. Counting from noon copes with clock changes. */
export function lastDays(days: number): Range {
  const today = startOf(dayOf(Date.now() / 1000));
  return { from: startOf(dayOf(today + DAY_S / 2 - (days - 1) * DAY_S)), to: startOf(dayOf(today + 1.5 * DAY_S)) };
}

/** All days a range touches */
export function daysIn({ from, to }: Range): string[] {
  const days: string[] = [];
  // Steps of 24 hours starting at noon, so a day with 23 or 25 hours is still hit exactly once.
  for (let t = startOf(dayOf(from)) + DAY_S / 2; t < to + DAY_S / 2; t += DAY_S) {
    const day = dayOf(t);
    if (startOf(day) < to) days.push(day);
  }
  return days;
}

const monthName = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
export const formatMonth = (month: string): string => monthName.format(new Date(`${month}-01T00:00:00Z`));

const dateTime = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: ZONE });
export const formatTime = (unix: number): string => dateTime.format(unix * 1000);
