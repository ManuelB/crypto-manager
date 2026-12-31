import { useMemo, useState } from 'react';
import { eventCounts, fieldReports, screenReports, visitsOf, type FieldReport, type Visit } from '../analytics/activity';
import { labelOf } from '../analytics/games';
import { formatTime, lastDays } from '../analytics/time';
import { useApp } from '../state';
import { Chart } from '../ui/Chart';
import { Card, Empty, Field, formatDuration, formatNumber, Page } from '../ui/basics';
import { AppPicker, DaysPicker, NoGames } from '../ui/parts';
import { ranking } from '../ui/specs';

const MAX_BARS = 12;
const MAX_VALUES = 8;
const FIRST = 5;
const PAGE = 20;

export function Activity() {
  const { entries, games, nameOf } = useApp();
  const [days, setDays] = useState(7);
  const [app, setApp] = useState('');
  const [chosen, setChosen] = useState('');
  const [shown, setShown] = useState(FIRST);
  const { events, screens, visits } = useMemo(() => {
    const range = lastDays(days);
    const only = app || undefined;
    return { events: eventCounts(entries, range, only), screens: screenReports(entries, range, only), visits: visitsOf(entries, range, only) };
  }, [entries, days, app]);
  const event = events.find((e) => e.name === chosen) ?? events.find((e) => e.name === 'game_start') ?? events[0];
  const fields = useMemo(() => (event ? fieldReports(entries, lastDays(days), event.name, app || undefined) : []), [entries, days, app, event?.name]);
  const gameName = (id: string) => games.find((g) => g.id === id)?.name ?? id;

  return (
    <Page title="Activity" lead="What players do in your games. New events appear by themselves." actions={
      <>
        <AppPicker value={app} onChange={setApp} all="All games" />
        <DaysPicker value={days} onChange={setDays} />
      </>
    }>
      {!event ? <Card>{games.length === 0 ? <NoGames /> : <Empty>Nothing has happened in this period.</Empty>}</Card> : (
        <>
          <Card title="Latest visits" hint="Open a visit to see it step by step.">
            <div className="visits">{visits.slice(0, shown).map((v) => <VisitRow key={v.session} visit={v} game={gameName(v.app)} player={nameOf(v.player)} />)}</div>
            {visits.length > shown && <button type="button" className="small" onClick={() => setShown(shown + PAGE)}>Show more</button>}
          </Card>
          {screens.length > 0 && (
            <Card title="How far visitors get" hint="Visits in which each screen was reached, in the usual order.">
              <Chart label="Visits per screen" spec={ranking(screens.slice(0, MAX_BARS).map((s) => ({ name: labelOf(s.name), value: s.visits })), 'Visits')} table={
                <table>
                  <thead><tr><th>Screen</th><th className="num">Visits</th><th className="num">Typical time on it</th></tr></thead>
                  <tbody>{screens.map((s) => <tr key={s.name}><td>{labelOf(s.name)}</td><td className="num">{formatNumber(s.visits)}</td><td className="num">{formatDuration(s.seconds)}</td></tr>)}</tbody>
                </table>
              } />
            </Card>
          )}
          <Card title="What happens how often">
            <Chart label="Number of events" spec={ranking(events.slice(0, MAX_BARS).map((e) => ({ name: labelOf(e.name), value: e.count })), 'Times')} table={
              <table>
                <thead><tr><th>Event</th><th className="num">Times</th><th className="num">Visits</th><th className="num">Players</th></tr></thead>
                <tbody>{events.map((e) => <tr key={e.name}><td>{labelOf(e.name)}</td><td className="num">{formatNumber(e.count)}</td><td className="num">{formatNumber(e.visits)}</td><td className="num">{formatNumber(e.players)}</td></tr>)}</tbody>
              </table>
            } />
          </Card>
          <Card title="Details of an event">
            <Field label="Event">
              <select value={event.name} onChange={(e) => setChosen(e.target.value)}>
                {events.map((e) => <option key={e.name} value={e.name}>{labelOf(e.name)} ({formatNumber(e.count)})</option>)}
              </select>
            </Field>
            {fields.length === 0 ? <Empty>The games send no details with this event.</Empty> : <Details fields={fields} />}
          </Card>
        </>
      )}
    </Page>
  );
}

function VisitRow({ visit: v, game, player }: { visit: Visit; game: string; player: string }) {
  const facts = [game, player, v.device, v.active > 0 && formatDuration(v.active), `${v.rounds} ${v.rounds === 1 ? 'round' : 'rounds'}`];
  return (
    <details>
      <summary><b>{formatTime(v.start)}</b> {facts.filter(Boolean).join(' · ')}</summary>
      <table>
        <thead><tr><th className="num">After</th><th>Event</th><th>Details</th></tr></thead>
        <tbody>
          {v.events.map((e, i) => (
            <tr key={i}>
              <td className="num">{formatDuration(e.t - v.start)}</td><td>{labelOf(e.n)}</td>
              <td>{Object.entries(e.d).map(([key, value]) => `${labelOf(key)}: ${typeof value === 'number' ? formatNumber(value) : typeof value === 'boolean' ? (value ? 'yes' : 'no') : value}`).join(', ') || '–'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

function Details({ fields }: { fields: FieldReport[] }) {
  const numbers = fields.filter((f) => f.kind === 'numbers');
  return (
    <>
      {fields.map((f) => {
        if (f.kind !== 'values') return null;
        const rest = f.values.slice(MAX_VALUES).reduce((sum, v) => sum + v.count, 0);
        const bars = [...f.values.slice(0, MAX_VALUES).map((v) => ({ name: v.value || '(empty)', value: v.count })), ...(rest > 0 ? [{ name: 'All others', value: rest }] : [])];
        return (
          <section key={f.field} className="detail">
            <h3>{labelOf(f.field)}</h3>
            <Chart label={`Values of ${labelOf(f.field)}`} spec={ranking(bars, 'Times')} table={
              <table>
                <thead><tr><th>{labelOf(f.field)}</th><th className="num">Times</th></tr></thead>
                <tbody>{f.values.slice(0, 100).map((v) => <tr key={v.value}><td>{v.value}</td><td className="num">{formatNumber(v.count)}</td></tr>)}</tbody>
              </table>
            } />
          </section>
        );
      })}
      {numbers.length > 0 && (
        <section className="detail">
          <h3>Numbers</h3>
          <table>
            <thead><tr><th>Detail</th><th className="num">Lowest</th><th className="num">Median</th><th className="num">Average</th><th className="num">Highest</th></tr></thead>
            <tbody>
              {numbers.map((f) => (
                <tr key={f.field}><td>{labelOf(f.field)}</td>{[f.min, f.median, f.average, f.max].map((n, i) => <td key={i} className="num">{formatNumber(Math.round(n * 10) / 10)}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}
