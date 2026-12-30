import { finalizeEvent, type Event } from 'nostr-tools/pure';
import { useEffect, useMemo, useRef, useState } from 'react';
import { listen } from '../../shared/listen';
import { fits, HIDDEN_KIND, HIDDEN_LIST, hiddenPlayers, SCORE_KIND, ScoreTable } from '../../shared/scores';
import { formatTime, monthRange } from '../analytics/time';
import { fetchLatest, publish } from '../data/relays';
import type { Board } from '../data/settings';
import { useApp } from '../state';
import { Card, Empty, formatNumber, Problem } from '../ui/basics';
import { useAction } from '../ui/hooks';

const TOP = 100;
const REDRAW_MS = 200;

/** What everyone can see in the game. Read straight from the relays and updated live; nothing of it is stored. */
export function PublicLeaderboard({ app, board, month }: { app: string; board: Board; month: string }) {
  const { session, settings } = useApp();
  const table = useRef(new ScoreTable(session.publicKey));
  const [version, setVersion] = useState(0);
  const [ready, setReady] = useState(false);
  const owner = session.publicKey;
  const hiddenList = useMemo(() => ({ kinds: [HIDDEN_KIND], authors: [owner], '#d': [HIDDEN_LIST], limit: 1 }), [owner]);

  useEffect(() => {
    table.current = new ScoreTable(owner);
    let redraw: ReturnType<typeof setTimeout> | undefined;
    const stop = listen(settings.relays, [{ kinds: [SCORE_KIND], '#p': [owner], limit: 500 }, hiddenList], (event) => {
      if (table.current.add(event)) redraw ??= setTimeout(() => { redraw = undefined; setVersion((v) => v + 1); }, REDRAW_MS);
    }, () => setReady(true));
    return () => {
      stop();
      clearTimeout(redraw);
    };
  }, [owner, settings.relays, hiddenList]);

  const toggle = useAction(async (player: string) => {
    // Always start from the published list. Otherwise a device that has not loaded it yet would overwrite it.
    const old = await fetchLatest(settings.relays, hiddenList);
    const players = hiddenPlayers(old);
    const next = players.includes(player) ? players.filter((p) => p !== player) : [...players, player];
    const event: Event = finalizeEvent({
      kind: HIDDEN_KIND, created_at: Math.max(Math.floor(Date.now() / 1000), (old?.created_at ?? 0) + 1),
      tags: [['d', HIDDEN_LIST], ...next.map((p) => ['p', p])], content: '',
    }, session.inboxKey);
    await publish(settings.relays, event);
    table.current.add(event);
    setVersion((v) => v + 1);
  });

  const scores = useMemo(() => {
    const { from, to } = monthRange(month);
    return table.current.scores().filter((s) => s.app === app && s.board === board.id && s.at >= from && s.at < to && fits(s.points, s.seconds, board));
  }, [version, app, board, month]);

  return (
    <Card title="Public leaderboard" hint="Players publish these results themselves, under a pseudonym. Everyone can see them. Hide entries with unsuitable names; they disappear from the game at once.">
      {scores.length === 0 ? <Empty>{ready ? 'Nobody has published a result this month.' : 'Loading …'}</Empty> : (
        <table>
          <thead><tr><th>Pseudonym</th><th className="num">Points</th><th className="num">Length</th><th>Period</th><th>Achieved</th><th /></tr></thead>
          <tbody>
            {scores.slice(0, TOP).map((s) => {
              const hidden = table.current.isHidden(s.player);
              return (
                <tr key={`${s.player}/${s.period}`} className={hidden ? 'muted' : undefined}>
                  <td>{s.name}{hidden && ' (hidden)'}</td><td className="num">{formatNumber(s.points)}</td><td className="num">{formatNumber(s.seconds)} s</td>
                  <td>{s.period}</td><td>{formatTime(s.at)}</td>
                  <td><button type="button" className="small" disabled={toggle.busy} onClick={() => toggle.run(s.player)}>{hidden ? 'Show again' : 'Hide'}</button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <Problem text={toggle.error} />
    </Card>
  );
}
