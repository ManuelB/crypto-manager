import { useEffect, useRef, useState } from 'react';
import { fileNameOf, markdownOf, type Feedback as Message } from '../analytics/feedback';
import { labelOf } from '../analytics/games';
import { formatTime } from '../analytics/time';
import { markFeedback } from '../data/settings';
import { download } from '../download';
import { useApp } from '../state';
import { Card, CopyButton, Empty, Field, formatDuration, formatNumber, Page, Problem } from '../ui/basics';
import { useAction } from '../ui/hooks';
import { AppPicker } from '../ui/parts';
import { speechLang, speechState, transcribe } from '../ui/speech';

const PAGE = 20;
/** More would hardly fit into one message to Claude. */
const MAX_COPIED = 50;
/** Texts made from recordings, as long as the page is open */
const transcripts = new Map<string, string>();

export function Feedback() {
  const { feedbacks, games, nameOf, settings, updateSettings } = useApp();
  const [app, setApp] = useState('');
  const [state, setState] = useState<'new' | 'done' | 'all'>('new');
  const [shown, setShown] = useState(PAGE);
  const [, redraw] = useState(0);
  const isDone = (f: Message) => f.id in settings.feedbackDone;
  const ofGame = feedbacks.filter((f) => !app || f.app === app);
  const fresh = ofGame.filter((f) => !isDone(f));
  const list = state === 'all' ? ofGame : state === 'new' ? fresh : ofGame.filter(isDone);
  const mark = useAction((which: Message[], done: boolean) => updateSettings({ feedbackDone: markFeedback(settings.feedbackDone, which, done) }));
  const copied = fresh.slice(0, MAX_COPIED);

  return (
    <Page title="Feedback" lead="What players have said and written. It is deleted here after 100 days." actions={
      <>
        <AppPicker value={app} onChange={setApp} all="All games" />
        <Field label="Show">
          <select value={state} onChange={(e) => setState(e.target.value as typeof state)}>
            <option value="new">New</option>
            <option value="done">Done</option>
            <option value="all">All</option>
          </select>
        </Field>
      </>
    }>
      <Problem text={mark.error} />
      {copied.length > 1 && (
        <div className="row">
          <CopyButton key={copied.map((f) => f.id).join()} text={markdownOf(copied, transcripts)} label={copied.length < fresh.length ? `Copy the latest ${copied.length} for Claude` : `Copy all ${copied.length} new for Claude`} />
          <button type="button" className="small" disabled={mark.busy} onClick={() => mark.run(copied, true)}>Mark them as done</button>
        </div>
      )}
      {list.length === 0 && <Card><Empty>{feedbacks.length === 0 ? 'No feedback yet. The SDK has the function feedback() for it.' : 'Nothing here.'}</Empty></Card>}
      {list.slice(0, shown).map((f) => (
        <FeedbackCard key={f.id} feedback={f} game={games.find((g) => g.id === f.app)?.name ?? f.app} player={nameOf(f.player)} done={isDone(f)}
          onMark={() => mark.run([f], !isDone(f))} busy={mark.busy} onTranscript={(text) => { transcripts.set(f.id, text); redraw((n) => n + 1); }} />
      ))}
      {list.length > shown && <button type="button" onClick={() => setShown(shown + PAGE)}>Show more</button>}
    </Page>
  );
}

interface CardProps {
  feedback: Message;
  game: string;
  player: string;
  done: boolean;
  busy: boolean;
  onMark(): void;
  onTranscript(text: string): void;
}

function FeedbackCard({ feedback: f, game, player, done, busy, onMark, onTranscript }: CardProps) {
  const transcript = transcripts.get(f.id);
  return (
    <section className="card feedback" aria-label={`Feedback of ${formatTime(f.at)}`}>
      <p className="hint"><b>{game}</b> · {formatTime(f.at)} · {player} {!done && <span className="chip new">New</span>}</p>
      {f.text && <blockquote>{f.text}</blockquote>}
      {f.recording && <Sound feedback={f} onTranscript={onTranscript} />}
      {transcript && <><p className="hint">Text made from the recording</p><blockquote>{transcript}</blockquote></>}
      <div className="row">
        <CopyButton text={markdownOf([f], transcripts)} label="Copy for Claude" />
        <button type="button" className="small" disabled={busy} onClick={onMark}>{done ? 'Mark as new' : 'Mark as done'}</button>
      </div>
      {Object.keys(f.context).length > 0 && (
        <details>
          <summary>Where and with what</summary>
          <table>
            <tbody>
              {Object.entries(f.context).map(([key, value]) => (
                <tr key={key}><th>{labelOf(key)}</th><td>{typeof value === 'boolean' ? (value ? 'yes' : 'no') : typeof value === 'number' ? formatNumber(value) : value}</td></tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </section>
  );
}

function Sound({ feedback: f, onTranscript }: { feedback: Message; onTranscript(text: string): void }) {
  const { store } = useApp();
  const recording = f.recording!;
  const lang = speechLang(f.context.lang);
  const [url, setUrl] = useState<string | null>(null);
  const [speech, setSpeech] = useState<'ready' | 'download' | 'none'>('none');
  const [heard, setHeard] = useState('');
  useEffect(() => { void speechState(lang).then(setSpeech); }, [lang]);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);

  const load = async () => {
    const file = await store?.recording(recording, recording.packets);
    if (!file) throw new Error('The recording is damaged.');
    return file;
  };
  const listen = useAction(async () => setUrl(URL.createObjectURL(await load())));
  const save = useAction(async () => download(await load(), fileNameOf(f)));
  const write = useAction(async () => {
    const text = await transcribe(await load(), lang, setHeard);
    setHeard('');
    setSpeech('ready');
    if (!text) throw new Error('No words were recognized.');
    onTranscript(text);
  });

  if (recording.missing > 0) {
    return <p className="hint">Recording of {formatDuration(recording.seconds)}: {recording.parts - recording.missing} of {recording.parts} parts have arrived. The rest follows when the player is online.</p>;
  }
  return (
    <>
      {url && <Player url={url} />}
      <div className="row">
        {!url && <button type="button" className="small" disabled={listen.busy} onClick={() => listen.run()}>▶ Listen ({formatDuration(recording.seconds)})</button>}
        <button type="button" className="small" disabled={save.busy} onClick={() => save.run()}>Download</button>
        {speech !== 'none' && (
          <button type="button" className="small" disabled={write.busy} onClick={() => write.run()}
            title="Happens on this device, nothing is sent. Takes as long as the recording.">
            {write.busy ? 'Listening …' : `Turn into text${speech === 'download' ? ' (loads about 200 MB once)' : ''}`}
          </button>
        )}
      </div>
      {heard && <p className="hint" role="status">{heard}</p>}
      <Problem text={listen.error ?? save.error ?? write.error} />
    </>
  );
}

function Player({ url }: { url: string }) {
  const ref = useRef<HTMLAudioElement>(null);
  // Recordings made by browsers do not say how long they are. Jumping far beyond the end makes the browser find out.
  const measure = () => {
    const audio = ref.current!;
    if (audio.duration !== Infinity) return;
    audio.addEventListener('timeupdate', () => { audio.currentTime = 0; }, { once: true });
    audio.currentTime = 1e7;
  };
  return <audio ref={ref} controls src={url} onLoadedMetadata={measure} />;
}
