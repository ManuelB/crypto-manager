import { useCallback, useEffect, useRef, useState } from 'react';
import { messageOf } from '../errors';

interface Loaded<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  reload(): void;
}

/** Reloads data whenever `key` changes. Late answers to an earlier request are dropped. */
export function useLoad<T>(key: string | null, load: () => Promise<T>): Loaded<T> {
  const [state, setState] = useState<{ key: string | null; data: T | null; error: string | null; loading: boolean }>({ key: null, data: null, error: null, loading: false });
  const [round, setRound] = useState(0);
  const latest = useRef(load);
  latest.current = load;

  useEffect(() => {
    if (key === null) return;
    let stale = false;
    setState((s) => ({ key, data: s.key === key ? s.data : null, error: null, loading: true }));
    latest.current().then(
      (data) => { if (!stale) setState({ key, data, error: null, loading: false }); },
      (error) => { if (!stale) setState((s) => ({ ...s, error: messageOf(error), loading: false })); },
    );
    return () => { stale = true; };
  }, [key, round]);

  return { data: state.data, error: state.error, loading: state.loading, reload: useCallback(() => setRound((r) => r + 1), []) };
}

interface Action<A extends unknown[]> {
  run(...args: A): Promise<boolean>;
  busy: boolean;
  error: string | null;
  clear(): void;
}

/** Runs an action and remembers whether it is running or has failed. `run` returns true on success. */
export function useAction<A extends unknown[]>(action: (...args: A) => Promise<unknown>): Action<A> {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(action);
  latest.current = action;
  const run = useCallback(async (...args: A) => {
    setBusy(true);
    setError(null);
    try {
      await latest.current(...args);
      return true;
    } catch (e) {
      console.error(e);
      setError(messageOf(e));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);
  return { run, busy, error, clear: useCallback(() => setError(null), []) };
}
