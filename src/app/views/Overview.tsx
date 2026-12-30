import { useMemo, useState } from 'react';
import { overview } from '../analytics/reports';
import { dayOf, startOf } from '../analytics/time';
import { useApp } from '../state';
import { Chart } from '../ui/Chart';
import { Card, Empty, Field, formatNumber, Page } from '../ui/basics';
import { AppPicker } from '../ui/parts';
import { dailyVisits, ranking } from '../ui/specs';

const DAY_S = 86_400;
const MAX_SOURCES = 8;

export function Overview() {
  const { entries, settings, syncing } = useApp();
  const [days, setDays] = useState(30);
  const [app, setApp] = useState('');
  const report = useMemo(() => {
    const today = startOf(dayOf(Date.now() / 1000));
    // Today is included. Counting from noon copes with clock changes.
    const range = { from: startOf(dayOf(today + DAY_S / 2 - (days - 1) * DAY_S)), to: startOf(dayOf(today + 1.5 * DAY_S)) };
    return overview(entries, range, settings.apps.map((a) => a.id), app || undefined);
  }, [entries, settings.apps, days, app]);

  const shownApps = settings.apps.filter((a) => !app || a.id === app);
  const byDay = Map.groupBy(report.daily, (d) => d.day);
  const sources = report.sources.slice(0, MAX_SOURCES).map((s) => ({ name: s.source, value: s.visits }));

  return (
    <Page title="Overview" actions={
      <>
        <AppPicker value={app} onChange={setApp} all="All games" />
        <Field label="Period">
          <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
            {[7, 30, 90].map((d) => <option key={d} value={d}>Last {d} days</option>)}
          </select>
        </Field>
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
          <Card title="Visits per day">
            <Chart label="Visits per day and game" spec={dailyVisits(report.daily, settings.apps)} table={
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

const formatDuration = (s: number) => (s < 60 ? `${Math.round(s)} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`);
