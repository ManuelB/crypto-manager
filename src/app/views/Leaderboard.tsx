import { useMemo, useState } from 'react';
import { leaderboard } from '../analytics/reports';
import { formatTime, monthOf, monthRange } from '../analytics/time';
import { useApp } from '../state';
import { Card, Empty, Field, formatNumber, Page } from '../ui/basics';
import { Address, AppPicker, MonthPicker, NoGames } from '../ui/parts';
import { PublicLeaderboard } from './PublicLeaderboard';

const TOP = 100;

export function Leaderboard() {
  const { entries, games, nameOf } = useApp();
  const [appId, setApp] = useState('');
  const [boardId, setBoard] = useState('');
  const [month, setMonth] = useState(() => monthOf(Date.now() / 1000));
  const app = games.find((a) => a.id === appId) ?? games[0];
  const board = app?.boards.find((b) => b.id === boardId) ?? app?.boards[0];
  const result = useMemo(
    () => (app && board ? leaderboard(entries, monthRange(month), app.id, board, nameOf) : null),
    [entries, month, app, board, nameOf],
  );

  if (games.length === 0) return <Page title="Leaderboard"><Card><NoGames /></Card></Page>;
  return (
    <Page title="Leaderboard" lead="The best result of each player in the selected month." actions={
      <>
        <AppPicker value={app?.id ?? ''} onChange={setApp} />
        <Field label="Board">
          <select value={board?.id ?? ''} onChange={(e) => setBoard(e.target.value)}>
            {app?.boards.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </Field>
        <MonthPicker value={month} onChange={setMonth} />
      </>
    }>
      <Card title="Your statistics" hint="Encrypted results of players who allowed statistics. Contests are based on these.">
        {!result || result.standings.length === 0 ? <Empty>No results for this month yet.</Empty> : (
          <table>
            <thead><tr><th className="num">Place</th><th>Player</th><th className="num">Points</th><th className="num">Rounds</th><th>Achieved</th><th>Wallet</th></tr></thead>
            <tbody>
              {result.standings.slice(0, TOP).map((s, i) => (
                <tr key={s.player}>
                  <td className="num">{i + 1}</td><td>{s.nickname}</td><td className="num">{formatNumber(s.points)}</td>
                  <td className="num">{s.rounds}</td><td>{formatTime(s.at)}</td><td>{s.wallet ? <Address value={s.wallet} /> : '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      {result && result.rejected.length > 0 && (
        <details className="card">
          <summary>{result.rejected.length} rejected {result.rejected.length === 1 ? 'result' : 'results'}</summary>
          <p className="hint">These results are outside the limits of the board. You can change the limits in the settings.</p>
          <table>
            <thead><tr><th>Player</th><th className="num">Points</th><th className="num">Length</th><th>Time</th><th>Reason</th></tr></thead>
            <tbody>
              {result.rejected.slice(0, TOP).map((r, i) => (
                <tr key={i}>
                  <td>{r.nickname}</td><td className="num">{Number.isNaN(r.points) ? '–' : formatNumber(r.points)}</td>
                  <td className="num">{Number.isNaN(r.seconds) ? '–' : `${formatNumber(r.seconds)} s`}</td><td>{formatTime(r.at)}</td><td>{r.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
      {app && board && <PublicLeaderboard app={app.id} board={board} month={month} />}
    </Page>
  );
}
