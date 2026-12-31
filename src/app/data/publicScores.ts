import type { Event } from 'nostr-tools/pure';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { connectionsTo } from '../../shared/connections';
import { HIDDEN_KIND, HIDDEN_LIST, SCORE_KIND, ScoreTable, type PublicScore } from '../../shared/scores';

const REDRAW_MS = 200;

export const hiddenListFilter = (owner: string) => ({ kinds: [HIDDEN_KIND], authors: [owner], '#d': [HIDDEN_LIST], limit: 1 });

export interface PublicScores {
  scores: PublicScore[];
  isHidden(player: string): boolean;
  /** Whether a relay has answered */
  ready: boolean;
  /** Takes over an event that has just been published. */
  add(event: Event): void;
}

/** What everyone can see in the games. Read straight from the relays and updated live; nothing of it is stored. */
export function usePublicScores(owner: string, relays: string[]): PublicScores {
  const table = useRef(new ScoreTable(owner));
  const [version, setVersion] = useState(0);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    table.current = new ScoreTable(owner);
    setReady(false);
    setVersion((v) => v + 1);
    let redraw: ReturnType<typeof setTimeout> | undefined;
    const stop = connectionsTo(relays).subscribe([{ kinds: [SCORE_KIND], '#p': [owner], limit: 500 }, hiddenListFilter(owner)], (event) => {
      if (table.current.add(event)) redraw ??= setTimeout(() => { redraw = undefined; setVersion((v) => v + 1); }, REDRAW_MS);
    }, () => setReady(true));
    return () => {
      stop();
      clearTimeout(redraw);
    };
  }, [owner, relays]);

  const add = useCallback((event: Event) => { if (table.current.add(event)) setVersion((v) => v + 1); }, []);
  return useMemo(() => ({
    scores: table.current.scores(), isHidden: (player: string) => table.current.isHidden(player), ready, add,
  }), [version, ready, add]);
}
