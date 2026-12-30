import { parse, View, type Spec } from 'vega';
import { expressionInterpreter } from 'vega-interpreter';
import { compile, type Config, type TopLevelSpec } from 'vega-lite';
import { Handler } from 'vega-tooltip';

/** Colors and font come from the stylesheet, so charts match the app in light and dark mode. */
function theme(): Config {
  const style = getComputedStyle(document.documentElement);
  const css = (name: string) => style.getPropertyValue(name).trim();
  const label = { labelColor: css('--ink-2'), titleColor: css('--ink-2'), labelFontSize: 12, titleFontSize: 12, titleFontWeight: 'normal' as const };
  return {
    background: 'transparent',
    font: 'system-ui, -apple-system, "Segoe UI", sans-serif',
    view: { stroke: null },
    axis: { ...label, gridColor: css('--grid'), domainColor: css('--axis'), tickColor: css('--axis'), labelPadding: 6 },
    axisY: { domain: false, ticks: false },
    axisX: { grid: false },
    legend: { ...label, title: null, orient: 'top', symbolType: 'stroke', symbolStrokeWidth: 3 },
    line: { strokeWidth: 2, strokeCap: 'round', strokeJoin: 'round' },
    point: { filled: true, size: 70, stroke: css('--surface'), strokeWidth: 2, opacity: 1 },
    rule: { color: css('--axis') },
    bar: { color: css('--series-1'), cornerRadiusEnd: 4 },
    text: { color: css('--ink'), fontSize: 12 },
    range: { category: Array.from({ length: 8 }, (_, i) => css(`--series-${i + 1}`)) },
  };
}

/**
 * Vega usually turns expressions into code with `new Function`. The interpreter does without,
 * otherwise the Content Security Policy would have to allow exactly that.
 */
export async function render(element: HTMLElement, spec: TopLevelSpec): Promise<() => void> {
  const compiled = compile(spec, { config: theme() }).spec as Spec;
  const view = new View(parse(compiled, undefined, { ast: true }), {
    expr: expressionInterpreter, container: element, renderer: 'svg', hover: true, tooltip: new Handler({ theme: 'custom' }).call,
  } as ConstructorParameters<typeof View>[1]);
  await view.runAsync();
  return () => view.finalize();
}
