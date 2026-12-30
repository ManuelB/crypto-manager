import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { TopLevelSpec } from 'vega-lite';

interface Props {
  /** Describes the chart for screen readers */
  label: string;
  spec: TopLevelSpec;
  /** The same numbers as a table */
  table: ReactNode;
}

const dark = matchMedia('(prefers-color-scheme: dark)');

export function Chart({ label, spec, table }: Props) {
  const element = useRef<HTMLDivElement>(null);
  const [isDark, setDark] = useState(dark.matches);
  const [failed, setFailed] = useState(false);
  const key = JSON.stringify(spec);

  useEffect(() => {
    const update = () => setDark(dark.matches);
    dark.addEventListener('change', update);
    return () => dark.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    let cancelled = false;
    let dispose = () => {};
    // Vega is large and only loaded when there is something to draw.
    void import('./vega')
      .then(({ render }) => (cancelled ? undefined : render(element.current!, JSON.parse(key))))
      .then((d) => {
        if (!d) return;
        if (cancelled) d();
        else dispose = d;
      })
      .catch((error) => {
        console.error(error);
        setFailed(true);
      });
    return () => {
      cancelled = true;
      dispose();
    };
  }, [key, isDark]);

  return (
    <figure className="chart">
      {failed ? <p className="empty">The chart could not be drawn. The table has the numbers.</p>
        : <div ref={element} className="plot" role="img" aria-label={label} />}
      <details open={failed}>
        <summary>Show as table</summary>
        {table}
      </details>
    </figure>
  );
}
