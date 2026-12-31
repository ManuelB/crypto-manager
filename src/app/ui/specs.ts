import type { TopLevelSpec } from 'vega-lite';
import type { AppConfig } from '../data/settings';
import type { Overview } from '../analytics/reports';

const SCHEMA = 'https://vega.github.io/schema/vega-lite/v6.json';
const day = { field: 'day', type: 'temporal', timeUnit: 'utcyearmonthdate' } as const;

/** Visits per day, one line per game. The color belongs to the game and stays the same when filtering. */
export function dailyVisits(daily: Overview['daily'], apps: AppConfig[]): TopLevelSpec {
  const shown = apps.filter((a) => daily.some((d) => d.app === a.id));
  return {
    $schema: SCHEMA,
    width: 'container',
    height: 220,
    data: { values: daily.filter((d) => apps.some((a) => a.id === d.app)) },
    encoding: { x: { ...day, axis: { title: null, format: '%-d %b', tickCount: 8 } } },
    layer: [
      {
        encoding: {
          y: { field: 'visits', type: 'quantitative', axis: { title: 'Visits', tickMinStep: 1, tickCount: 4 } },
          color: {
            field: 'app', type: 'nominal', sort: apps.map((a) => a.id),
            scale: { domain: apps.map((a) => a.id) },
            legend: shown.length < 2 ? null : { labelExpr: labelExpr(apps), values: shown.map((a) => a.id) },
          },
        },
        layer: [
          { mark: 'line' },
          { transform: [{ filter: { param: 'hover', empty: false } }], mark: 'point' },
        ],
      },
      {
        transform: [{ pivot: 'app', value: 'visits', groupby: ['day'] }],
        mark: { type: 'rule', strokeWidth: 1 },
        encoding: {
          opacity: { condition: { param: 'hover', empty: false, value: 1 }, value: 0 },
          tooltip: [
            { ...day, title: 'Day', format: '%-d %b %Y' },
            ...shown.map((a) => ({ field: a.id, type: 'quantitative' as const, title: a.name })),
          ],
        },
        params: [{ name: 'hover', select: { type: 'point', fields: ['day'], nearest: true, on: 'pointerover', clear: 'pointerout' } }],
      },
    ],
  };
}

/** Horizontal bars with the value at the end, largest first */
export function ranking(rows: { name: string; value: number }[], valueTitle: string): TopLevelSpec {
  return {
    $schema: SCHEMA,
    width: 'container',
    height: { step: 32 },
    data: { values: rows },
    encoding: {
      y: { field: 'name', type: 'nominal', sort: null, axis: { title: null, labelLimit: 180 } },
      x: { field: 'value', type: 'quantitative', axis: null, scale: { domainMin: 0 } },
      tooltip: [{ field: 'name', title: ' ' }, { field: 'value', type: 'quantitative', title: valueTitle, format: ',' }],
    },
    layer: [
      { mark: { type: 'bar', height: 18 } },
      { mark: { type: 'text', align: 'left', dx: 6 }, encoding: { text: { field: 'value', type: 'quantitative', format: ',' } } },
    ],
  };
}

/** The names are text inside the expression, hence JSON.stringify against quotes in a name. */
function labelExpr(apps: AppConfig[]): string {
  return apps.reduceRight((rest, a) => `datum.label === ${JSON.stringify(a.id)} ? ${JSON.stringify(a.name)} : ${rest}`, 'datum.label');
}
