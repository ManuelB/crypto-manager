import '../app/style.css';
import { createLeaderboard, createTracker, type Leaderboard, type Tracker } from '../sdk';

const input = (id: string) => document.getElementById(id) as HTMLInputElement;
const log = (text: string) => { document.getElementById('log')!.textContent = text; };
const query = new URLSearchParams(location.search);
input('key').value = query.get('key') ?? '';
input('app').value = query.get('app') ?? 'my-game';
if (query.get('board')) input('board').value = query.get('board')!;

const options = () => ({ app: input('app').value, adminKey: input('key').value.trim(), relays: import.meta.env.VITE_RELAYS?.split(',') });
const result = () => ({ board: input('board').value, points: input('points').valueAsNumber, seconds: input('seconds').valueAsNumber });

function attempt(action: () => void): void {
  try {
    action();
  } catch (error) {
    log(error instanceof Error ? error.message : String(error));
  }
}

// ---------- Statistics: encrypted, only the owner can read them ----------
let tracker: Tracker | null = null;
input('consent').addEventListener('change', () => attempt(() => {
  tracker ??= createTracker(options());
  tracker.consent(input('consent').checked);
}));

document.getElementById('game')!.addEventListener('submit', (e) => {
  e.preventDefault();
  if (!input('consent').checked || !tracker) return log('Nothing is sent without permission.');
  tracker.track('game_start');
  tracker.score({ ...result(), nickname: input('nickname').value, wallet: input('wallet').value.trim() });
  log('Sent. It appears in Crypto Manager by itself.');
});

// ---------- Feedback: encrypted as well, sent when somebody presses the button ----------
let recorder: MediaRecorder | null = null;
let recording: Blob | undefined;
let began = 0;
let seconds = 0;
const note = (text: string) => { document.getElementById('feedback-log')!.textContent = text; };
const failed = (error: unknown) => note(error instanceof Error ? error.message : String(error));

document.getElementById('record')!.addEventListener('click', async ({ target }) => {
  const button = target as HTMLButtonElement;
  if (recorder) return recorder.stop();
  try {
    const microphone = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } });
    const chunks: Blob[] = [];
    recorder = new MediaRecorder(microphone, { audioBitsPerSecond: 16_000 });
    recorder.ondataavailable = (e) => chunks.push(e.data);
    recorder.onstop = () => {
      microphone.getTracks().forEach((t) => t.stop());
      seconds = (Date.now() - began) / 1000;
      recording = new Blob(chunks, { type: recorder!.mimeType });
      recorder = null;
      button.textContent = 'Record again';
      note(`Recorded ${Math.round(seconds)} s, ${Math.round(recording.size / 1000)} KB.`);
    };
    recorder.start();
    began = Date.now();
    button.textContent = 'Stop';
  } catch (error) {
    failed(error);
  }
});
document.getElementById('feedback')!.addEventListener('submit', (e) => {
  e.preventDefault();
  if (!input('consent').checked || !tracker) return note('Nothing is sent without permission.');
  note('Sending …');
  tracker.feedback({ text: input('feedback-text').value, recording, seconds, context: { zone: 'test game' } })
    .then((delivered) => note(delivered ? 'Thank you! It has arrived.' : 'Thank you! It will be sent as soon as possible.'), failed);
});

// ---------- Leaderboard: public ----------
let leaderboard: Leaderboard | null = null;
let stop = () => {};

function show(): Leaderboard {
  const { board } = result();
  leaderboard ??= createLeaderboard({ ...options(), boards: { [board]: { maxPoints: 1_000_000, minSeconds: 0 } } });
  stop();
  stop = leaderboard.watch({ board }, ({ state, rows }) => {
    document.getElementById('rows')!.replaceChildren(...rows.slice(0, 10).map(({ name, points, own }) => {
      const item = document.createElement('li');
      item.textContent = `${name}: ${points.toLocaleString('en-GB')} points${own ? ' (you)' : ''}`;
      return item;
    }));
    document.getElementById('board-state')!.textContent = rows.length > 0 ? '' : { loading: 'Loading …', ready: 'No entries this month.', offline: 'The relays cannot be reached.' }[state];
  });
  return leaderboard;
}
document.getElementById('show')!.addEventListener('click', () => attempt(show));
document.getElementById('publish')!.addEventListener('click', () => attempt(() => {
  show().join();
  const published = show().submit({ ...result(), name: input('pseudonym').value });
  log(published ? `Published as ${show().nameOf()}.` : 'Not published: you already have a better result.');
}));
document.getElementById('withdraw')!.addEventListener('click', () => attempt(() => show().removeAll()));
