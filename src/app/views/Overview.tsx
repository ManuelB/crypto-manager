import { useMemo, useState } from 'react';
import { overview } from '../analytics/reports';
import { lastDays } from '../analytics/time';
import { useApp } from '../state';
import { Chart } from '../ui/Chart';
import { Card, Empty, formatDuration, formatNumber, Page } from '../ui/basics';
import { AppPicker, DaysPicker } from '../ui/parts';
import { dailyVisits, ranking } from '../ui/specs';

const MAX_SOURCES = 8;
/** There are eight colors that can be told apart. */
const MAX_LINES = 8;

export function Overview() {
  const { entries, games, syncing } = useApp();
  const [days, setDays] = useState(30);
  const [app, setApp] = useState('');
  const report = useMemo(() => overview(entries, lastDays(days), games.map((a) => a.id), app || undefined), [entries, games, days, app]);

  const shownApps = games.filter((a) => !app || a.id === app);
  const byDay = Map.groupBy(report.daily, (d) => d.day);
  const sources = report.sources.slice(0, MAX_SOURCES).map((s) => ({ name: s.source, value: s.visits }));

  return (
    <Page title="Overview" actions={
      <>
        <AppPicker value={app} onChange={setApp} all="All games" />
        <DaysPicker value={days} onChange={setDays} />
      </>
    }>
      <div className="tiles">
        <Tile label="Visits" value={formatNumber(report.visits)} />
        <Tile label="Players" value={formatNumber(report.players)} />
        <Tile label="Rounds played" value={formatNumber(report.rounds)} />
        <Tile label="Active time per visit" value={formatDuration(report.secondsPerVisit)} />
        <Tile label="Through affiliates" value={formatNumber(report.referred)} />
      </div>
      {report.visits === 0 ? (
        <Card>
          <Empty>
            {syncing ? 'Fetching data from the relays …' : <>No data for this period yet. The <a href="#settings">settings</a> show how your games can send some.</>}
          </Empty>
        </Card>
      ) : (
        <>
          <Card title="Visits per day" hint={!app && games.length > MAX_LINES ? `The chart shows ${MAX_LINES} of ${games.length} games, the table all of them.` : undefined}>
            <Chart label="Visits per day and game" spec={dailyVisits(report.daily, app ? games : games.slice(0, MAX_LINES))} table={
              <table>
                <thead><tr><th>Day</th>{shownApps.map((a) => <th key={a.id} className="num">{a.name}</th>)}</tr></thead>
                <tbody>
                  {[...byDay].reverse().map(([day, rows]) => (
                    <tr key={day}><td>{day}</td>{shownApps.map((a) => <td key={a.id} className="num">{rows.find((r) => r.app === a.id)?.visits ?? 0}</td>)}</tr>
                  ))}
                </tbody>
              </table>
            } />
          </Card>
          <Card title="Where visitors come from">
            <Chart label="Visits by source" spec={ranking(sources, 'Visits')} table={
              <table>
                <thead><tr><th>Source</th><th className="num">Visits</th></tr></thead>
                <tbody>{report.sources.map((s) => <tr key={s.source}><td>{s.source}</td><td className="num">{formatNumber(s.visits)}</td></tr>)}</tbody>
              </table>
            } />
          </Card>
        </>
      )}
    </Page>
  );
}

const Tile = ({ label, value }: { label: string; value: string }) => (
  <div className="tile"><span>{label}</span><strong>{value}</strong></div>
);
