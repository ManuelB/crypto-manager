# Connecting a game

The SDK is built with `npm run build`: `dist/sdk/tracker.js` is for `<script>` tags, `dist/sdk/tracker.mjs` for bundlers. You can also download it in the settings of the manager. Copy it into your game instead of linking to it, so nobody else can change what runs there.

## 1. Choose an ID

Give the game an ID such as `my-game`, and one to every game mode or level whose points should be compared, its board. **You do not have to add anything in the manager:** games and boards appear there with their first data. All the game needs is your public key (`npub…`) from the settings.

## 2. Ask for consent

The game has to ask, and for children a grown-up has to answer. Remember the answer in the game.

- **Without `consent(true)` nothing is stored or sent.** `consent(false)` deletes everything the SDK has stored.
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
- `nickname` and `wallet` are optional. Without a nickname, players appear as "Player 1a2b". Contests with prizes need a wallet address; for children, that of a parent.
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
| `leaderboard_open`, `sound`, `pause` | | Which buttons are used? |

**Never send names, chat, room codes or anything else a player has typed.**

The SDK adds by itself: at the start of a visit `session_start` with the referring website (only its name), language, kind of device, operating system, browser and whether this browser has been here before; `active` with the time the page was visible; and `error` with the kind of error and the line of code, never its message, at most five times per visit.

## 4. Add a public leaderboard (optional)

The leaderboard is independent of the statistics. It is not encrypted, so **say on the page that it is public and that players should use a pseudonym.**

```js
const leaderboard = CryptoManager.createLeaderboard({
  app: 'my-game', adminKey: 'npub1…',
  boards: { default: { maxPoints: 1000, minSeconds: 10 } },     // impossible results are not shown
});
leaderboard.submit({ name: 'Turbo Turtle', board: 'default', points: 830, seconds: 64 });
const stop = leaderboard.watch({ board: 'default' }, ({ state, rows }) => {
  // called again after every change. rows: place, name, points, seconds, details, own
});
```

- Only call `submit` after the player has entered a pseudonym. It publishes the best result per name and returns `false` if there is already a better one.
- A new leaderboard starts every month. For other periods, pass `period`, such as `'2027-W01'`, to both functions.
- `state` is `loading`, `ready` or `offline`. `details` can hold further numbers.
- Offer a button that calls `removeAll()`. It withdraws everything published from this browser.
- `watch` connects to the relays, which then see the IP address of the player. Call it when the leaderboard is opened, not when the page loads.
- In the manager, "Leaderboard" shows the entries and lets you hide them.

## 5. Allow the relays

If the game has a Content Security Policy, it has to allow the relays:

```
connect-src 'self' wss://nos.lol wss://relay.primal.net wss://nostr.mom wss://offchain.pub
```

## 6. Check that data arrives

Open the manager next to the game and play a round. The result appears by itself while the manager says "Live". "Open test game" in the settings sends packets without a game.

## 7. Names, limits and affiliate links (optional)

Under "Settings", "Games", you can change the names that were made from the IDs, and set the highest possible score and the shortest possible round per board. Results outside of these do not count. Set limits before you offer a prize. Affiliate links need the address of the game.

Everyone can send data to your public key, also under an ID that is not yours. "Hide this game" removes such a game from all views.
