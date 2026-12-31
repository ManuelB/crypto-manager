import { playerName } from '../../shared/player';
import type { TrackEvent } from '../../shared/protocol';
import type { Entry } from '../data/store';
import type { Board, Settings } from '../data/settings';
import { dayOf, daysIn, type Range } from './time';

interface Fact extends TrackEvent {
  app: string;
  session: string;
  player: string;
  ref: string | undefined;
}

/** All events of a period, optionally for one game only */
export function* facts(entries: Entry[], { from, to }: Range, app?: string): Generator<Fact> {
  for (const { batch } of entries) {
    if (app && batch.app !== app) continue;
    for (const e of batch.ev) {
      if (e.t >= from && e.t < to) yield { ...e, app: batch.app, session: batch.s, player: batch.p, ref: batch.ref };
    }
  }
}

export interface Overview {
  visits: number;
  players: number;
  rounds: number;
  /** Average active time per visit */
  secondsPerVisit: number;
  referred: number;
  daily: { day: string; app: string; visits: number }[];
  sources: { source: string; visits: number }[];
}

export function overview(entries: Entry[], range: Range, apps: string[], app?: string): Overview {
  const visits = new Map<string, { day: string; app: string; source: string; referred: boolean }>();
  const players = new Set<string>();
  let rounds = 0;
  let seconds = 0;
  for (const f of facts(entries, range, app)) {
    players.add(`${f.app}/${f.player}`);
    if (f.n === 'game_start') rounds++;
    if (f.n === 'active' && typeof f.d.seconds === 'number') seconds += Math.min(Math.max(f.d.seconds, 0), 86_400);
    if (!visits.has(f.session)) visits.set(f.session, { day: dayOf(f.t), app: f.app, source: 'direct', referred: Boolean(f.ref) });
    const visit = visits.get(f.session)!;
    if (f.ref) visit.source = 'Affiliate link';
    else if (f.n === 'session_start' && typeof f.d.from === 'string' && f.d.from) visit.source = f.d.from;
  }

  const perDay = new Map<string, number>();
  const perSource = new Map<string, number>();
  for (const v of visits.values()) {
    perDay.set(`${v.day}/${v.app}`, (perDay.get(`${v.day}/${v.app}`) ?? 0) + 1);
    perSource.set(v.source, (perSource.get(v.source) ?? 0) + 1);
  }
  const shown = app ? [app] : apps;
  return {
    visits: visits.size,
    players: players.size,
    rounds,
    secondsPerVisit: visits.size === 0 ? 0 : seconds / visits.size,
    referred: [...visits.values()].filter((v) => v.referred).length,
    daily: daysIn(range).flatMap((day) => shown.map((a) => ({ day, app: a, visits: perDay.get(`${day}/${a}`) ?? 0 }))),
    sources: [...perSource].map(([source, n]) => ({ source, visits: n })).sort((a, b) => b.visits - a.visits),
  };
}

export interface Standing {
  player: string;
  nickname: string;
  points: number;
  seconds: number;
  at: number;
  rounds: number;
  wallet: `0x${string}` | null;
}

export interface Leaderboard {
  standings: Standing[];
  /** Results that are impossible within the limits of the board */
  rejected: { nickname: string; points: number; seconds: number; at: number; reason: string }[];
}

/** The best result per player. In a tie, whoever got there first is ahead. */
export function leaderboard(entries: Entry[], range: Range, app: string, board: Board, nameOf = playerName): Leaderboard {
  const best = new Map<string, Standing>();
  const rejected: Leaderboard['rejected'] = [];
  for (const f of facts(entries, range, app)) {
    if (f.n !== 'score' || f.d.board !== board.id) continue;
    const points = typeof f.d.points === 'number' ? f.d.points : NaN;
    const seconds = typeof f.d.seconds === 'number' ? f.d.seconds : NaN;
    const nickname = typeof f.d.nickname === 'string' && f.d.nickname ? f.d.nickname : nameOf(f.player);
    const reason = implausible(points, seconds, board);
    if (reason) {
      rejected.push({ nickname, points, seconds, at: f.t, reason });
      continue;
    }
    const old = best.get(f.player);
    const wallet = typeof f.d.wallet === 'string' ? (f.d.wallet as `0x${string}`) : old?.wallet ?? null;
    const better = !old || points > old.points || (points === old.points && f.t < old.at);
    best.set(f.player, {
      ...(better ? { player: f.player, nickname, points, seconds, at: f.t } : old),
      wallet,
      rounds: (old?.rounds ?? 0) + 1,
    });
  }
  return {
    standings: [...best.values()].sort((a, b) => b.points - a.points || a.at - b.at),
    rejected: rejected.sort((a, b) => b.at - a.at),
  };
}

function implausible(points: number, seconds: number, { maxPoints, minSeconds }: Board): string | null {
  if (!Number.isInteger(points) || points < 0) return 'not a valid score';
  if (maxPoints !== null && points > maxPoints) return `more than ${maxPoints.toLocaleString('en-GB')} points`;
  if (!(seconds >= minSeconds)) return `shorter than ${minSeconds} s`;
  return null;
}

export interface AffiliateResult {
  affiliate: `0x${string}`;
  visits: number;
  /** Distinct visitors who stayed long enough and played a round */
  qualified: number;
  /** Commission in euros */
  amount: number;
}

/** Every visitor counts once per game and period, for the affiliate who sent them first. */
export function affiliates(entries: Entry[], range: Range, rules: Settings['affiliate'], app?: string): AffiliateResult[] {
  const visitors = new Map<string, { ref: string; since: number; active: number; played: boolean }>();
  const visits = new Map<string, Set<string>>();
  for (const f of facts(entries, range, app)) {
    if (!f.ref) continue;
    if (!visits.has(f.ref)) visits.set(f.ref, new Set());
    visits.get(f.ref)!.add(f.session);
    const key = `${f.app}/${f.player}`;
    const visitor = visitors.get(key) ?? { ref: f.ref, since: f.t, active: 0, played: false };
    if (f.t < visitor.since) Object.assign(visitor, { ref: f.ref, since: f.t });
    if (f.n === 'active' && typeof f.d.seconds === 'number') visitor.active += Math.max(f.d.seconds, 0);
    if (f.n === 'game_start') visitor.played = true;
    visitors.set(key, visitor);
  }

  const qualified = new Map<string, number>();
  for (const v of visitors.values()) {
    if (v.played && v.active >= rules.minActiveSeconds) qualified.set(v.ref, (qualified.get(v.ref) ?? 0) + 1);
  }
  return [...visits].map(([ref, sessions]) => {
    const count = qualified.get(ref) ?? 0;
    const cents = Math.min(Math.round(count * rules.rate * 100), Math.round(rules.monthlyCap * 100));
    return { affiliate: ref as `0x${string}`, visits: sessions.size, qualified: count, amount: cents / 100 };
  }).sort((a, b) => b.qualified - a.qualified || b.visits - a.visits);
}
