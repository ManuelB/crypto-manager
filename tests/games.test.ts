import { describe, expect, it } from 'vitest';
import { gamesOf, labelOf, titleOf } from '../src/app/analytics/games';

const configured = { id: 'runner', name: 'The Runner', url: 'https://example.org/', boards: [{ id: 'z', name: 'Zen', maxPoints: 10, minSeconds: 5 }] };

describe('Games', () => {
  it('appear with their boards, in the order they were first seen', () => {
    const games = gamesOf([], [{ app: 'word-quiz' }, { app: 'liberty-ski', board: 'white-lightning' }, { app: 'word-quiz', board: 'easy' }, { app: 'liberty-ski', board: 'dipsy' }, { app: 'liberty-ski', board: 'dipsy' }]);
    expect(games.map((g) => [g.id, g.name, g.boards.map((b) => b.name)])).toEqual([
      ['word-quiz', 'Word Quiz', ['Easy']], ['liberty-ski', 'Liberty Ski', ['Dipsy', 'White Lightning']],
    ]);
    expect(games[1]!.boards[0]).toMatchObject({ maxPoints: null, minSeconds: 0 });
  });

  it('keep names and limits from the settings, new boards follow', () => {
    const [game, ...rest] = gamesOf([configured], [{ app: 'runner', board: 'a' }, { app: 'runner', board: 'z' }]);
    expect(rest).toEqual([]);
    expect(game).toMatchObject({ name: 'The Runner', boards: [{ id: 'z', maxPoints: 10 }, { id: 'a', name: 'A' }] });
    expect(configured.boards).toHaveLength(1);
  });

  it('can be hidden', () => {
    expect(gamesOf([configured], [{ app: 'fake' }], ['fake', 'runner'])).toEqual([]);
  });

  it('are limited, so a flood of invented games does not block the manager', () => {
    const flood = Array.from({ length: 5000 }, (_, i) => ({ app: `fake-${i}`, board: 'x' }));
    const games = gamesOf([configured], [...flood, ...flood.map((_, i) => ({ app: 'runner', board: `b${i}` }))]);
    expect(games).toHaveLength(50);
    expect(games[0]!.boards).toHaveLength(100);
  });

  it('have readable names', () => {
    expect([titleOf('body-move-ninja'), titleOf('2048'), labelOf('run_finish'), labelOf('fps')]).toEqual(['Body Move Ninja', '2048', 'Run finish', 'Fps']);
  });
});
