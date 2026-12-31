# Connecting a game

The SDK is built with `npm run build`: `dist/sdk/tracker.js` is for `<script>` tags, `dist/sdk/tracker.mjs` for bundlers. You can also download it in the settings of the manager. Copy it into your game instead of linking to it, so nobody else can change what runs there.

## 1. Choose an ID

Give the game an ID such as `my-game`, and one to every game mode or level whose points should be compared, its board. **You do not have to add anything in the manager:** games and boards appear there with their first data. All the game needs is your public key (`npub…`) from the settings.

## 2. Ask for consent

The game has to ask, and for children a grown-up has to answer. Remember the answer in the game.

- **Without `consent(true)` nothing is stored or sent.** `consent(false)` deletes everything the SDK has stored. If you have a leaderboard, call its `removeAll()` first.
- With the consent, the browser makes a key pair for the player. It signs statistics and leaderboard entries ([ADR 0011](adr/0011-player-keys.md)). Mention it in the question.
- Mention in your privacy notice what is sent: events, scores, active time, the website a visitor came from, and nickname and wallet address if given, and what the SDK adds by itself (see below).
- If you send more later, change the question and ask again.

## 3. Send events

```js
const tracker = CryptoManager.createTracker({ app: 'my-game', adminKey: 'npub1…' });
tracker.consent(true);                       // on every start, as soon as the answer is known
tracker.track('screen', { name: 'menu' });   // whenever the screen changes
tracker.track('game_start', { mode: 'easy' });   // when a round starts
tracker.score({ board: 'default', points: 830, seconds: 64, nickname: 'Mia', wallet: '0x…' });
```

- `game_start` is needed for commissions: only visitors who played count.
- `seconds` is the length of the round. It is needed to sort out impossible results.
- `nickname` and `wallet` are optional. Without a nickname, players appear under their public pseudonym or as "Player 3f2a9", from the hash of their public key. Contests with prizes need a wallet address; for children, that of a parent.
- Affiliate links work without further code: the SDK reads `?ref=0x…` from the address.

Events leave the browser after two seconds, results at once. If the manager is open, they show up there immediately.

### What is worth sending

"Activity" in the manager shows every event you send, how often it happens and what its details look like. You can choose the names freely: lower-case letters, digits and underscores, with up to 12 details that are texts, numbers or yes/no. These have proved useful:

| Event | Details | Answers |
| --- | --- | --- |
| `screen` | `name` | How far do visitors get, and where do they leave? The manager has a chart of its own for this |
| `loaded` | `seconds` | Do people wait too long? |
| `camera` | `ok`, `reason` | Does the set-up work? The same goes for a phone or a controller |
| `game_start` | `mode`, `level`, `control` | What do they play, and with what? |
| `round_finish` | points, length, hits and misses, `fps` | Is it too hard, too easy or too slow? |
| `round_abort` | `reason`, `percent` | Where do they give up? |
| `leaderboard_name`, `sound`, `pause` | | Which buttons are used? |

**Never send names, chat, room codes or anything else a player has typed.** The one exception is feedback, see [section 5](#5-let-players-give-feedback-optional).

The SDK adds by itself: at the start of a visit `session_start` with the referring website (only its name), language, kind of device, operating system, browser and whether this browser has been here before; `active` with the time the page was visible; and `error` with the kind of error and the line of code, never its message, at most five times per visit.

## 4. Add a public leaderboard (optional)

Results get onto the leaderboard without any action by the player. It is not encrypted, so **say in the question for consent and next to the leaderboard that it is public, and that a name should be a pseudonym.** Only create it after the consent.

```js
const leaderboard = CryptoManager.createLeaderboard({
  app: 'my-game', adminKey: 'npub1…',
  boards: { default: { maxPoints: 1000, minSeconds: 10 } },     // impossible results are not shown
});
leaderboard.submit({ board: 'default', points: 830, seconds: 64 });   // after every round
leaderboard.nameOf();                                                 // "Player 3f2a9"
leaderboard.rename('Turbo Turtle');                                   // optional, also changes published entries
const stop = leaderboard.watch({}, ({ state, rows }) => {
  // called again after every change. rows: place, board, name, points, seconds, details, own
});
```

- `submit` publishes the best result per player and board, and returns `false` if there is already a better one.
- `watch` reports all boards at once, or a single one with `{ board: 'default' }`.
- If several people play at one device, pass `player: 0`, `1` and so on to `submit`, and as the last argument to `nameOf` and `rename`. Each has a key pair of their own.
- A new leaderboard starts every month. For other periods, pass `period`, such as `'2027-W01'`, to both functions.
- `state` is `loading`, `ready` or `offline`. `details` can hold further numbers.
- Offer a button that calls `removeAll()`. It withdraws everything published from this browser, and nothing is published any more until you call `join()`. `joined()` tells which it is.
- `watch` connects to the relays, which then see the IP address of the player. Call it after the consent.
- In the manager, "Leaderboard" shows the entries and lets you hide them.

## 5. Let players give feedback (optional)

```js
const delivered = await tracker.feedback({
  text: 'The door does not open',                   // up to 1000 characters
  recording: blob, seconds: 12.4,                   // from MediaRecorder: webm, mp4 or ogg, up to 950 KB
  context: { level: 3, x: 12.5, version: '96c7e8f' }, // up to eight details that help to find the problem
});
```

- Text, recording or both. The SDK adds browser with major version, system, language, size of the window and touch or not.
- `true` means that the relays have everything. With `false`, it waits in the browser for up to seven days and is sent as soon as possible, also on the next visit. Say thank you in both cases, but in different words.
- It throws without consent, without content, and if the recording is of another kind or too large. **Call it only when the player presses a button for it**, and say next to it who gets the recording, for how long it is kept (100 days), and that nobody should mention names or addresses.
- Record with a low bit rate, such as `new MediaRecorder(stream, { audioBitsPerSecond: 16_000 })`. That is 2 KB per second. Stop the microphone right afterwards.
- For speech to text, use `SpeechRecognition` only with `processLocally = true`, and only if `SpeechRecognition.available({ langs, processLocally: true })` says so. Otherwise the browser sends the voice to its maker.
- A Content Security Policy needs `media-src blob:` if players can listen to their recording.
- In the manager, "Feedback" shows it, with "Copy for Claude" as Markdown for a coding agent. If your game has a command that takes a picture of a place, add it to `PICTURES` in `src/app/analytics/feedback.ts`.

[ADR 0013](adr/0013-feedback.md) describes the format.

## 6. Allow the relays

If the game has a Content Security Policy, it has to allow the relays:

```
connect-src 'self' wss://nos.lol wss://relay.primal.net wss://nostr.mom wss://offchain.pub wss://relay.snort.social wss://nostr.bitcoiner.social wss://purplerelay.com
```

Four of them are in use at a time. If one refuses, for example because of too many requests (HTTP 429), the next one takes over ([ADR 0012](adr/0012-relay-failover.md)). If you pass `relays` of your own, there are no spare ones.

## 7. Check that data arrives

Open the manager next to the game and play a round. The result appears by itself while the manager says "Live". "Open test game" in the settings sends packets without a game.

## 8. Names, limits and affiliate links (optional)

Under "Settings", "Games", you can change the names that were made from the IDs, and set the highest possible score and the shortest possible round per board. Results outside of these do not count. Set limits before you offer a prize. Affiliate links need the address of the game.

Everyone can send data to your public key, also under an ID that is not yours. "Hide this game" removes such a game from all views.
