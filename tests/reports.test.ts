import { describe, expect, it } from 'vitest';
import { affiliates, leaderboard, overview } from '../src/app/analytics/reports';
import { monthRange, startOf } from '../src/app/analytics/time';
import { ANNA, BEN, visit } from './helpers';

const range = monthRange('2027-01');
const t = startOf('2027-01-10') + 3600;
const board = { id: 'arcade', name: 'Arcade', maxPoints: 5000, minSeconds: 60 };
const rules = { rate: 0.05, monthlyCap: 0.1, minActiveSeconds: 30 };
const score = (points: number, at = t, more = {}) => ['score', at, { board: 'arcade', points, seconds: 120, ...more }] as ['score', number, Record<string, string | number>];

describe('Leaderboard', () => {
  it('takes the best result per player, in a tie the earlier one', () => {
    const { standings } = leaderboard([
      visit('runner', 'a', [score(100), score(900, t + 50, { nickname: 'Mia' }), score(400, t + 99)]),
      visit('runner', 'b', [score(900, t + 10, { nickname: 'Leo' })]),
    ], range, 'runner', board);
    expect(standings.map((s) => [s.nickname, s.points, s.rounds])).toEqual([['Leo', 900, 1], ['Mia', 900, 3]]);
  });

  it('sorts out impossible results with a reason', () => {
    const { standings, rejected } = leaderboard([
      visit('runner', 'a', [score(5001), score(10, t, { seconds: 5 }), score(1.5), score(-1)]),
      visit('runner', 'b', [['score', t, { board: 'arcade', points: 10 }]]),
    ], range, 'runner', board);
    expect(standings).toEqual([]);
    expect(rejected).toHaveLength(5);
  });

  it('separates games, boards and months', () => {
    const { standings } = leaderboard([
      visit('quiz', 'a', [score(1)]),
      visit('runner', 'b', [score(2, t, { board: 'survival' })]),
      visit('runner', 'c', [score(3, range.to)]),
      visit('runner', 'd', [score(4, range.from)]),
    ], range, 'runner', board);
    expect(standings.map((s) => s.points)).toEqual([4]);
  });

  it('keeps a wallet given in a worse round', () => {
    const { standings } = leaderboard([visit('runner', 'a', [score(900), score(5, t + 9, { wallet: ANNA })])], range, 'runner', board);
    expect(standings[0]).toMatchObject({ points: 900, wallet: ANNA });
  });
});

describe('Affiliates', () => {
  const played = (at = t) => [['session_start', at], ['active', at, { seconds: 30 }], ['game_start', at]] as Parameters<typeof visit>[2];

  it('counts only visitors who stayed long enough and played', () => {
    const result = affiliates([
      visit('runner', '1', played(), ANNA),
      visit('runner', '2', [['session_start', t], ['active', t, { seconds: 500 }]], ANNA),
      visit('runner', '3', [['game_start', t], ['active', t, { seconds: 29 }]], ANNA),
      visit('runner', '4', played()),
    ], range, rules);
    expect(result).toEqual([{ affiliate: ANNA, visits: 3, qualified: 1, amount: 0.05 }]);
  });

  it('counts every visitor once, for the first affiliate', () => {
    const result = affiliates([
      visit('runner', '1', played(t + 100), BEN),
      visit('runner', '1', played(t), ANNA),
      visit('runner', '1', played(t + 200), ANNA),
    ], range, rules);
    expect(result.map((r) => [r.affiliate, r.qualified])).toEqual([[ANNA, 1], [BEN, 0]]);
  });

  it('respects the limit and calculates in whole cents', () => {
    const many = Array.from({ length: 9 }, (_, i) => visit('runner', `m${i}`, played(), ANNA));
    expect(affiliates(many, range, rules)[0]).toMatchObject({ qualified: 9, amount: 0.1 });
    expect(affiliates(many.slice(0, 3), range, { ...rules, rate: 0.033, monthlyCap: 9 })[0]!.amount).toBe(0.1);
  });
});

describe('Overview', () => {
  it('counts visits, players, rounds and sources', () => {
    const o = overview([
      visit('runner', 'a', [['session_start', t, { from: 'example.org' }], ['game_start', t], ['active', t, { seconds: 40 }]]),
      visit('runner', 'a', [['session_start', t + 86_400], ['active', t + 86_400, { seconds: 20 }]]),
      visit('quiz', 'b', [['session_start', t], ['game_start', t], ['game_start', t]], ANNA),
    ], range, ['runner', 'quiz']);
    expect(o).toMatchObject({ visits: 3, players: 2, rounds: 3, secondsPerVisit: 20, referred: 1 });
    expect(o.daily).toHaveLength(62);
    expect(o.daily.filter((d) => d.visits > 0)).toEqual([
      { day: '2027-01-10', app: 'runner', visits: 1 },
      { day: '2027-01-10', app: 'quiz', visits: 1 },
      { day: '2027-01-11', app: 'runner', visits: 1 },
    ]);
    expect(o.sources.map((s) => s.source).sort()).toEqual(['Affiliate link', 'direct', 'example.org']);
  });
});
