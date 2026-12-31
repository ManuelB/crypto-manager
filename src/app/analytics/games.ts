import type { AppConfig } from '../data/settings';

/** Anyone can send packets with any ID. The list has to stay usable even then. */
const MAX_GAMES = 50;
const MAX_BOARDS = 100;

export interface Seen {
  app: string;
  board?: string;
}

/** "liberty-ski" becomes "Liberty Ski", "run_finish" becomes "Run finish". */
export const titleOf = (id: string): string => id.split(/[-_]+/).filter(Boolean).map((w) => w[0]!.toUpperCase() + w.slice(1)).join(' ');
export const labelOf = (name: string): string => {
  const words = name.replaceAll('_', ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/**
 * All games that have sent data, without anyone having to add them. The settings only contribute names, addresses and
 * limits. Known games keep their place, new ones follow in the order they were first seen.
 */
export function gamesOf(configured: AppConfig[], seen: Iterable<Seen>, hidden: readonly string[] = []): AppConfig[] {
  const games = new Map(configured.map((a) => [a.id, { ...a, boards: [...a.boards] }]));
  const known = new Map(configured.map((a) => [a.id, a.boards.length]));
  for (const { app, board } of seen) {
    let game = games.get(app);
    if (!game) {
      if (games.size >= MAX_GAMES) continue;
      games.set(app, (game = { id: app, name: titleOf(app), url: '', boards: [] }));
    }
    if (board && game.boards.length < MAX_BOARDS && !game.boards.some((b) => b.id === board)) {
      game.boards.push({ id: board, name: titleOf(board) || board, maxPoints: null, minSeconds: 0 });
    }
  }
  return [...games.values()].filter((g) => !hidden.includes(g.id)).map((g) => {
    const fixed = known.get(g.id) ?? 0;
    return { ...g, boards: [...g.boards.slice(0, fixed), ...g.boards.slice(fixed).sort((a, b) => a.name.localeCompare(b.name))] };
  });
}
