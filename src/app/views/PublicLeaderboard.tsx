import { finalizeEvent } from 'nostr-tools/pure';
import { useMemo } from 'react';
import { fits, HIDDEN_KIND, HIDDEN_LIST, hiddenPlayers } from '../../shared/scores';
import { formatTime, monthRange } from '../analytics/time';
import { hiddenListFilter } from '../data/publicScores';
import { fetchLatest, publish } from '../data/relays';
import type { Board } from '../data/settings';
import { useApp } from '../state';
import { Card, Empty, formatNumber, Problem } from '../ui/basics';
import { useAction } from '../ui/hooks';

const TOP = 100;

export function PublicLeaderboard({ app, board, month }: { app: string; board: Board; month: string }) {
  const { session, settings, publicScores } = useApp();
  const { scores, isHidden, ready, add } = publicScores;

  const toggle = useAction(async (player: string) => {
    // Always start from the published list. Otherwise a device that has not loaded it yet would overwrite it.
    const old = await fetchLatest(settings.relays, hiddenListFilter(session.publicKey));
    const players = hiddenPlayers(old);
    const next = players.includes(player) ? players.filter((p) => p !== player) : [...players, player];
    const event = finalizeEvent({
      kind: HIDDEN_KIND, created_at: Math.max(Math.floor(Date.now() / 1000), (old?.created_at ?? 0) + 1),
      tags: [['d', HIDDEN_LIST], ...next.map((p) => ['p', p])], content: '',
    }, session.inboxKey);
    await publish(settings.relays, event);
    add(event);
  });

  const shown = useMemo(() => {
    const { from, to } = monthRange(month);
    const limits = { maxPoints: board.maxPoints ?? Infinity, minSeconds: board.minSeconds };
    return scores.filter((s) => s.app === app && s.board === board.id && s.at >= from && s.at < to && fits(s.points, s.seconds, limits));
  }, [scores, app, board, month]);

  return (
    <Card title="Public leaderboard" hint="The games publish these results, under a pseudonym or as &quot;Player&quot; and five characters. Everyone can see them. Hide entries with unsuitable names; they disappear from the game at once.">
      {shown.length === 0 ? <Empty>{ready ? 'Nobody has published a result this month.' : 'Loading …'}</Empty> : (
        <table>
          <thead><tr><th>Player</th><th className="num">Points</th><th className="num">Length</th><th>Period</th><th>Achieved</th><th /></tr></thead>
          <tbody>
            {shown.slice(0, TOP).map((s) => {
              const hidden = isHidden(s.player);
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
