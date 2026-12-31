import { describe, expect, it } from 'vitest';
import { eventCounts, fieldReports, screenReports, visitsOf } from '../src/app/analytics/activity';
import { monthRange, startOf } from '../src/app/analytics/time';
import { visit } from './helpers';

const range = monthRange('2027-01');
const t = startOf('2027-01-10') + 3600;
const entries = [
  visit('ski', 'a', [
    ['session_start', t, { device: 'phone', os: 'iOS', browser: 'Safari' }], ['screen', t, { name: 'start' }], ['screen', t + 10, { name: 'trail' }],
    ['game_start', t + 20, { level: 'sport' }], ['run_finish', t + 80, { points: 300, ok: true }], ['screen', t + 80, { name: 'result' }], ['active', t + 100, { seconds: 90 }],
    ['screen', t + 90, { name: 'trail' }], ['game_start', t + 95, { level: 'sport' }],
  ]),
  visit('ski', 'b', [['screen', t + 500, { name: 'start' }], ['screen', t + 530, { name: 'trail' }], ['game_start', t + 540, { level: 'easy' }], ['run_finish', t + 600, { points: 100, ok: false }]]),
  visit('quiz', 'a', [['screen', t, { name: 'menu' }], ['run_finish', range.to, { points: 9 }]]),
];

describe('Activity', () => {
  it('counts events, visits and players', () => {
    expect(eventCounts(entries, range, 'ski').slice(0, 3)).toEqual([
      { name: 'screen', count: 6, visits: 2, players: 2 }, { name: 'game_start', count: 3, visits: 2, players: 2 }, { name: 'run_finish', count: 2, visits: 2, players: 2 },
    ]);
    expect(eventCounts(entries, range).map((e) => e.name)).not.toContain('active');
    expect(eventCounts(entries, range).find((e) => e.name === 'screen')!.players).toBe(3); // the same ID in another game is somebody else
  });

  it('summarizes numbers and counts everything else', () => {
    expect(fieldReports(entries, range, 'run_finish')).toEqual([
      { field: 'ok', kind: 'values', values: [{ value: 'no', count: 1 }, { value: 'yes', count: 1 }] },
      { field: 'points', kind: 'numbers', count: 2, min: 100, median: 200, average: 200, max: 300 },
    ]);
    expect(fieldReports(entries, range, 'game_start', 'ski')).toEqual([{ field: 'level', kind: 'values', values: [{ value: 'sport', count: 2 }, { value: 'easy', count: 1 }] }]);
    expect(fieldReports(entries, range, 'unknown')).toEqual([]);
  });

  it('shows how far visitors get and how long they stay', () => {
    expect(screenReports(entries, range, 'ski')).toEqual([
      { name: 'start', visits: 2, seconds: 20 }, { name: 'trail', visits: 2, seconds: 70 }, { name: 'result', visits: 1, seconds: 10 },
    ]);
  });

  it('lists visits step by step, latest first', () => {
    const visits = visitsOf(entries, range, 'ski');
    expect(visits.map((v) => [v.player, v.rounds, v.active, v.device])).toEqual([['player-b', 1, 0, ''], ['player-a', 2, 90, 'phone, iOS, Safari']]);
    expect(visits[1]!.events.map((e) => e.n)).toEqual(['session_start', 'screen', 'screen', 'game_start', 'run_finish', 'screen', 'screen', 'game_start']);
  });
});
