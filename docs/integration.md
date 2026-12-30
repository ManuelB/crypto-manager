# Connecting a game

Build the SDK with `npm run build`. `dist/sdk/tracker.js` is for `<script>` tags, `dist/sdk/tracker.mjs` for bundlers. Your public key (`npub…`) is in the settings under "Add tracking".

```js
const tracker = CryptoManager.createTracker({ app: 'liberty-ski', adminKey: 'npub1…' });
tracker.consent(true);                       // on every start, as soon as the answer is known
tracker.track('game_start');
tracker.score({ board: 'sport', points: 830, seconds: 64, nickname: 'Mia', wallet: '0x…' });
```

- **Without `consent(true)` nothing is stored or sent.** `consent(false)` deletes everything the SDK has stored.
- `game_start` is needed for commissions: only visitors who played count.
- `board` has to match an ID in the settings. Points are only compared within a board.
- `seconds` is needed to sort out impossible results.
- `nickname` and `wallet` are optional. For children, the wallet is that of a parent.
- Affiliate links work without further code: the SDK reads `?ref=0x…` from the address.

The game's Content Security Policy has to allow the relays:

```
connect-src 'self' wss://nos.lol wss://relay.primal.net wss://nostr.mom wss://offchain.pub
```

Neither game has been changed yet. These are the places.

## LibertySki

1. Copy `tracker.js` to `game/lib/` and load it in `game/index.html` before `js/analytics.js`.
2. `game/js/analytics.js` already asks a grown-up and knows the answer as `said`. The question names Google Analytics; its text has to mention the new recipient too.

   ```js
   const tracker = CryptoManager.createTracker({ app: 'liberty-ski', adminKey: 'npub1…' });
   // in apply(), next to start() and stop():
   tracker.consent(said === true);
   // in SkiStats.send(), after the fields have been checked:
   if (name === 'game_start') tracker.track('game_start');
   if (name === 'run_finish') tracker.score({ board: o.level, points: o.points, seconds: o.seconds });
   ```

   `send` returns early while Google's script is not running (`!gtag`). Move that check behind these lines if the manager should also get data without Google.
3. The README promises that nicknames are never sent. As long as that holds, players appear as "Player 1a2b" on the leaderboard, and contests need another way to reach the winners.

## Body Move Ninja

1. Copy `tracker.js` to `public/` and load it in `index.html`.
2. Add the relays to `connect-src` in `server/headers.mjs`, as shown above.
3. The game has no question about statistics yet. Add one on the start screen and pass the answer to `consent`.
4. In `src/game/Game.ts`, call `track('game_start')` when a round starts, and at the end, in `finish()`:

   ```ts
   tracker.score({ board: this.mode, points: stats.score, seconds });
   ```

   `seconds` is the length of the round, probably `this.director.elapsed`. `this.mode` is `arcade` or `survival`, which matches the default settings.
5. For contests with prizes, the results screen needs fields for a nickname and a parent's address.
6. The privacy section in the README has to be updated.
