import { useState, type FormEvent } from 'react';
import type { Settings } from '../data/settings';
import { completeIdentity, prepareIdentity, unlock, unlockWithWords, type NewIdentity, type Session } from '../identity/identity';
import { useAction } from '../ui/hooks';
import { Field, Notice, Problem } from '../ui/basics';

interface Props {
  onDone(result: { session: Session; settings: Settings }): void;
}

export function Login({ onDone }: Props) {
  const [step, setStep] = useState<'start' | 'words' | 'recover'>('start');
  const [created, setCreated] = useState<NewIdentity | null>(null);
  const enter = useAction(async () => onDone(await unlock()));
  const create = useAction(async () => {
    setCreated(await prepareIdentity());
    setStep('words');
  });
  const busy = enter.busy || create.busy;

  return (
    <div className="login">
      <h1>Crypto Manager</h1>
      {step === 'start' && (
        <>
          <p className="lead">Statistics, affiliates, contests and donations. No server and no account: your passkey is the key.</p>
          <button type="button" className="primary wide" disabled={busy} onClick={() => enter.run()}>{enter.busy ? 'Opening …' : 'Sign in with passkey'}</button>
          <button type="button" className="wide" disabled={busy} onClick={() => create.run()}>{create.busy ? 'Creating passkey …' : 'Set up'}</button>
          <button type="button" className="link" disabled={busy} onClick={() => setStep('recover')}>Lost your passkey? Sign in with recovery words</button>
          <Problem text={enter.error ?? create.error} />
          <p className="hint">The passkey only works on <b>{location.hostname}</b>.</p>
        </>
      )}
      {step === 'words' && created && <Words identity={created} onDone={onDone} />}
      {step === 'recover' && <Recover onDone={onDone} onBack={() => setStep('start')} />}
    </div>
  );
}

function Words({ identity, onDone }: Props & { identity: NewIdentity }) {
  const words = identity.words.split(' ');
  const [asked] = useState(() => crypto.getRandomValues(new Uint32Array(1))[0]! % 12);
  const [answer, setAnswer] = useState('');
  const correct = answer.trim().toLowerCase() === words[asked];
  const finish = useAction(async () => onDone(await completeIdentity(identity)));
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (correct) void finish.run(); }}>
      <h2>Write down your recovery words</h2>
      <p>If you lose all your passkeys, these twelve words are the only way back to your data and your money. Write them on paper and show them to nobody.</p>
      <ol className="words">{words.map((w, i) => <li key={i}>{w}</li>)}</ol>
      <Field label={`To check: word number ${asked + 1}`}>
        <input value={answer} onChange={(e) => setAnswer(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} />
      </Field>
      <Problem text={finish.error} />
      <button className="primary wide" disabled={!correct || finish.busy}>{finish.busy ? 'Setting up …' : 'Done'}</button>
    </form>
  );
}

function Recover({ onDone, onBack }: Props & { onBack(): void }) {
  const [words, setWords] = useState('');
  const recover = useAction(async () => onDone(await unlockWithWords(words)));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void recover.run();
  };
  return (
    <form onSubmit={submit}>
      <h2>Sign in with recovery words</h2>
      <Notice kind="warning">Only ever enter the words here. First check the address in the address bar: <b>{location.host}</b></Notice>
      <Field label="Twelve words, separated by spaces">
        <textarea rows={3} value={words} onChange={(e) => setWords(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} />
      </Field>
      <Problem text={recover.error} />
      <button className="primary wide" disabled={recover.busy || words.trim().split(/\s+/).length !== 12}>{recover.busy ? 'Opening …' : 'Sign in'}</button>
      <button type="button" className="link" onClick={onBack}>Back</button>
    </form>
  );
}
