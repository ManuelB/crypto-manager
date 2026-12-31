import { useState, type ReactNode } from 'react';
import { isAddress } from 'viem';

const euro = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'EUR' });
const number = new Intl.NumberFormat('en-GB');
export const formatEuro = (n: number): string => euro.format(n);
export const formatNumber = (n: number): string => number.format(n);
/** 42 s, 3 min 5 s, 2 h 10 min */
export const formatDuration = (s: number): string =>
  s < 60 ? `${Math.round(s)} s` : s < 3600 ? `${Math.floor(s / 60)} min ${Math.round(s % 60)} s` : `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
export const shortAddress = (a: string): string => `${a.slice(0, 6)}…${a.slice(-4)}`;

/** What is wrong with a recipient address, or null. Upper and lower case carry a checksum against typos. */
export function addressProblem(address: string): string | null {
  if (isAddress(address)) return null;
  if (isAddress(address, { strict: false })) return 'The checksum of the address does not match. One character is probably wrong.';
  return 'A Base address starts with 0x and has 42 characters. Solana addresses do not work.';
}

export function Page({ title, lead, actions, children }: { title: string; lead?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <>
      <header className="page-head">
        <div>
          <h1>{title}</h1>
          {lead && <p className="lead">{lead}</p>}
        </div>
        {actions && <div className="row">{actions}</div>}
      </header>
      {children}
    </>
  );
}

export function Card({ title, hint, children }: { title?: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <section className="card">
      {title && <h2>{title}</h2>}
      {hint && <p className="hint">{hint}</p>}
      {children}
    </section>
  );
}

export function Notice({ kind = 'info', children }: { kind?: 'info' | 'warning' | 'error'; children: ReactNode }) {
  const icon = { info: 'ℹ', warning: '⚠', error: '✕' }[kind];
  return (
    <div className={`notice ${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      <span aria-hidden="true">{icon}</span>
      <div>{children}</div>
    </div>
  );
}

export const Problem = ({ text }: { text: string | null }) => (text ? <Notice kind="error">{text}</Notice> : null);
export const Empty = ({ children }: { children: ReactNode }) => <p className="empty">{children}</p>;

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

export function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" className="small" onClick={() => navigator.clipboard.writeText(text).then(() => {
      setDone(true);
      setTimeout(() => setDone(false), 1500);
    })}>
      {done ? 'Copied ✓' : label}
    </button>
  );
}
