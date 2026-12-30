# 0005: Visualization library

- Status: accepted
- Date: 2026-12-30

## Context

The manager shows visits per day, sources and affiliates. More evaluations will follow. Charts have to work in light and dark mode, on phones and under a strict Content Security Policy, because the same page holds keys to money ([0003](0003-encryption.md)).

## Options

| Library | For | Against |
| --- | --- | --- |
| **Vega-Lite 6** | A chart is a piece of JSON: it can be stored, shared and later written by the admin. Tooltips and selections included | Large (279 KB compressed). Uses `new Function` by default |
| Observable Plot 0.6 | Small, elegant, a few lines per chart | Charts are code, not data. Little interaction |
| ECharts 6 | Many chart types, fast with large amounts of data | Large, its own configuration world |
| Chart.js 4 | Small, widely known | Only common chart types, draws on canvas, so no text for screen readers |
| D3 | Full control | Every chart is programming work |

## Decision

**Vega-Lite.** Descriptions as data fit a tool that is meant to grow with new questions.

- Expressions run through `vega-interpreter`. The policy can therefore forbid `unsafe-eval`.
- The library is loaded only when there is something to draw. Signing in stays fast.
- Colors come from the stylesheet and have been checked for color blindness in both modes. A color belongs to a game and stays the same when filtering.
- Every chart has a table with the same numbers.

## Consequences

- The first chart of a visit loads 279 KB more, afterwards it comes from the cache.
- The interpreter is slower than generated code. With a few hundred points that cannot be noticed.
- Charts written by the admin are possible with this choice, but not built yet.

## Revisit when

- a chart needs more than about 10,000 points, or
- the manager only ever needs simple bars and lines: then Plot would do.
