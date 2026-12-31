import { useEffect, useRef, type ReactNode } from 'react';
import { useApp } from '../state';
import { networkOf } from '../chain/networks';
import { formatMonth, monthOf, shiftMonth } from '../analytics/time';
import { Empty, Field, Notice, Problem, shortAddress } from './basics';
import { useAction } from './hooks';

export function MonthPicker({ value, onChange, upcoming }: { value: string; onChange(month: string): void; upcoming?: boolean }) {
  const current = monthOf(Date.now() / 1000);
  const months = upcoming ? [0, 1, 2, 3].map((i) => shiftMonth(current, i)) : Array.from({ length: 12 }, (_, i) => shiftMonth(current, -i));
  return (
    <Field label="Month">
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {months.map((m) => <option key={m} value={m}>{formatMonth(m)}</option>)}
      </select>
    </Field>
  );
}

export const NoGames = () => <Empty>No game has sent anything yet. Games appear here by themselves with their first data. The <a href="#settings">settings</a> show how to connect one.</Empty>;

export function AppPicker({ value, onChange, all }: { value: string; onChange(app: string): void; all?: string }) {
  const { games } = useApp();
  return (
    <Field label="Game">
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {all && <option value="">{all}</option>}
        {games.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>
    </Field>
  );
}

export function DaysPicker({ value, onChange }: { value: number; onChange(days: number): void }) {
  return (
    <Field label="Period">
      <select value={value} onChange={(e) => onChange(Number(e.target.value))}>
        <option value={1}>Today</option>
        {[7, 30, 90].map((d) => <option key={d} value={d}>Last {d} days</option>)}
      </select>
    </Field>
  );
}

export function Address({ value }: { value: string }) {
  const { settings } = useApp();
  return <a className="mono" href={`${networkOf(settings).explorer}/address/${value}`} target="_blank" rel="noreferrer" title={value}>{shortAddress(value)}</a>;
}

interface PayDialogProps {
  title: string;
  /** What exactly will happen, with amounts */
  children: ReactNode;
  confirm: string;
  /** Reason why it cannot be confirmed yet */
  blocked?: string | null;
  onConfirm(): Promise<unknown>;
  onClose(done: boolean): void;
}

/**
 * Last check before every payment. The browser's passkey dialog shows neither amount nor recipient,
 * so both have to be here.
 */
export function PayDialog({ title, children, confirm, blocked, onConfirm, onClose }: PayDialogProps) {
  const { settings } = useApp();
  const network = networkOf(settings);
  const ref = useRef<HTMLDialogElement>(null);
  const action = useAction(onConfirm);
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} aria-label={title} onCancel={(e) => { e.preventDefault(); if (!action.busy) onClose(false); }}>
      <h2>{title}</h2>
      {children}
      <p className={network.test ? 'hint' : 'hint strong'}>Network: {network.name}{!network.test && '. Payments cannot be reversed.'}</p>
      <Problem text={action.error} />
      {blocked && <Notice>{blocked}</Notice>}
      <div className="row end">
        <button type="button" disabled={action.busy} onClick={() => onClose(false)}>Cancel</button>
        <button type="button" className="primary" disabled={action.busy || Boolean(blocked)} onClick={async () => { if (await action.run()) onClose(true); }}>
          {action.busy ? 'Working …' : confirm}
        </button>
      </div>
    </dialog>
  );
}
