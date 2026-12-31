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
