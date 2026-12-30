import '../app/style.css';
import { createTracker, type Tracker } from '../sdk/tracker';

const input = (id: string) => document.getElementById(id) as HTMLInputElement;
const log = (text: string) => { document.getElementById('log')!.textContent = text; };
const query = new URLSearchParams(location.search);
input('key').value = query.get('key') ?? '';
input('app').value = query.get('app') ?? 'body-move-ninja';
if (query.get('board')) input('board').value = query.get('board')!;

let tracker: Tracker | null = null;

function connect(): Tracker | null {
  try {
    tracker ??= createTracker({ app: input('app').value, adminKey: input('key').value.trim(), relays: import.meta.env.VITE_RELAYS?.split(',') });
    return tracker;
  } catch (error) {
    log(error instanceof Error ? error.message : String(error));
    return null;
  }
}

input('consent').addEventListener('change', () => connect()?.consent(input('consent').checked));

document.getElementById('game')!.addEventListener('submit', (e) => {
  e.preventDefault();
  if (!input('consent').checked) return log('Nothing is sent without permission.');
  const t = connect();
  if (!t) return;
  t.track('game_start');
  t.score({
    board: input('board').value, points: input('points').valueAsNumber, seconds: input('seconds').valueAsNumber,
    nickname: input('nickname').value, wallet: input('wallet').value.trim(),
  });
  log('Sent. Now fetch new data in Crypto Manager.');
});
