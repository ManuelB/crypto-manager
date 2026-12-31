import type { Value } from '../../shared/protocol';
import type { Entry } from '../data/store';
import { facts } from './reports';
import type { Range } from './time';

/** Sent by the SDK every few minutes. It says how long, not what. */
const HEARTBEAT = 'active';
/** The event with which games report what is on the screen, with the field "name" */
const SCREEN = 'screen';

export interface EventCount {
  name: string;
  count: number;
  visits: number;
  players: number;
}

/** How often each event happened, most frequent first */
export function eventCounts(entries: Entry[], range: Range, app?: string): EventCount[] {
  const events = new Map<string, { count: number; visits: Set<string>; players: Set<string> }>();
  for (const f of facts(entries, range, app)) {
    if (f.n === HEARTBEAT) continue;
    let e = events.get(f.n);
    if (!e) events.set(f.n, (e = { count: 0, visits: new Set(), players: new Set() }));
    e.count++;
    e.visits.add(f.session);
    e.players.add(`${f.app}/${f.player}`);
  }
  return [...events].map(([name, e]) => ({ name, count: e.count, visits: e.visits.size, players: e.players.size }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

export type FieldReport =
  | { field: string; kind: 'values'; values: { value: string; count: number }[] }
  | { field: string; kind: 'numbers'; count: number; min: number; median: number; average: number; max: number };

/** What the details of one event look like: numbers are summarized, everything else is counted. */
export function fieldReports(entries: Entry[], range: Range, event: string, app?: string): FieldReport[] {
  const fields = new Map<string, Value[]>();
  for (const f of facts(entries, range, app)) {
    if (f.n !== event) continue;
    for (const [key, value] of Object.entries(f.d)) {
      if (!fields.has(key)) fields.set(key, []);
      fields.get(key)!.push(value);
    }
  }
  return [...fields].map(([field, all]): FieldReport => {
    const numbers = all.filter((v) => typeof v === 'number');
    if (numbers.length > all.length / 2) {
      numbers.sort((a, b) => a - b);
      return { field, kind: 'numbers', count: numbers.length, min: numbers[0]!, max: numbers.at(-1)!, median: median(numbers), average: numbers.reduce((s, n) => s + n, 0) / numbers.length };
    }
    const counts = new Map<string, number>();
    for (const v of all) {
      const text = typeof v === 'boolean' ? (v ? 'yes' : 'no') : String(v);
      counts.set(text, (counts.get(text) ?? 0) + 1);
    }
    return { field, kind: 'values', values: [...counts].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || a.value.localeCompare(b.value)) };
  }).sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'values' ? -1 : 1));
}

export interface ScreenReport {
  name: string;
  /** Visits that got there */
  visits: number;
  /** Median of the time until the next screen, over all times it was shown */
  seconds: number;
}

/** How far visitors get, in the order in which they typically see the screens */
export function screenReports(entries: Entry[], range: Range, app?: string): ScreenReport[] {
  const screens = new Map<string, { visits: Set<string>; positions: number[]; seconds: number[] }>();
  for (const { events, session } of visitsOf(entries, range, app)) {
    const shown = events.filter((e) => e.n === SCREEN && typeof e.d.name === 'string');
    const order = new Map<string, number>();
    shown.forEach((e, i) => {
      const name = String(e.d.name);
      if (!order.has(name)) order.set(name, order.size);
      let s = screens.get(name);
      if (!s) screens.set(name, (s = { visits: new Set(), positions: [], seconds: [] }));
      if (!s.visits.has(session)) s.positions.push(order.get(name)!);
      s.visits.add(session);
      s.seconds.push((shown[i + 1] ?? events.at(-1)!).t - e.t);
    });
  }
  return [...screens].map(([name, s]) => ({ name, visits: s.visits.size, seconds: median(s.seconds.sort((a, b) => a - b)), position: s.positions.reduce((a, b) => a + b, 0) / s.positions.length }))
    .sort((a, b) => a.position - b.position || b.visits - a.visits)
    .map(({ name, visits, seconds }) => ({ name, visits, seconds }));
}

export interface Visit {
  session: string;
  app: string;
  player: string;
  start: number;
  /** Time the page was visible, as far as reported */
  active: number;
  rounds: number;
  device: string;
  events: { n: string; t: number; d: Record<string, Value> }[];
}

/** Every visit with everything that happened in it, latest first */
export function visitsOf(entries: Entry[], range: Range, app?: string): Visit[] {
  const visits = new Map<string, Visit>();
  for (const f of facts(entries, range, app)) {
    const key = `${f.app}/${f.session}`;
    let v = visits.get(key);
    if (!v) visits.set(key, (v = { session: key, app: f.app, player: f.player, start: f.t, active: 0, rounds: 0, device: '', events: [] }));
    v.start = Math.min(v.start, f.t);
    if (f.n === 'game_start') v.rounds++;
    if (f.n === 'session_start') v.device = [f.d.device, f.d.os, f.d.browser].filter((d) => typeof d === 'string').join(', ');
    if (f.n === HEARTBEAT) v.active += typeof f.d.seconds === 'number' ? Math.min(Math.max(f.d.seconds, 0), 86_400) : 0;
    else v.events.push({ n: f.n, t: f.t, d: f.d });
  }
  const list = [...visits.values()].filter((v) => v.events.length > 0);
  // Stable: events of the same second stay in the order in which they were sent.
  for (const v of list) v.events.sort((a, b) => a.t - b.t);
  return list.sort((a, b) => b.start - a.start);
}

/** Of a sorted list */
function median(sorted: number[]): number {
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}
