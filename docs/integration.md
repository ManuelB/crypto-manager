# Connecting a game

The SDK is built with `npm run build`: `dist/sdk/tracker.js` is for `<script>` tags, `dist/sdk/tracker.mjs` for bundlers. You can also download it in the settings of the manager. Copy it into your game instead of linking to it, so nobody else can change what runs there.

## 1. Add the game in the manager

Under "Settings", "Games", give it a name, an ID and its address. Add a board for every game mode or level whose points should be compared, with the highest possible score and the shortest possible round. Your public key (`npub…`) is shown above.

## 2. Ask for consent

The game has to ask, and for children a grown-up has to answer. Remember the answer in the game.

- **Without `consent(true)` nothing is stored or sent.** `consent(false)` deletes everything the SDK has stored.
- Mention in your privacy notice what is sent: events, scores, active time, the website a visitor came from, and nickname and wallet address if given.

## 3. Send events

```js
const tracker = CryptoManager.createTracker({ app: 'my-game', adminKey: 'npub1…' });
tracker.consent(true);                       // on every start, as soon as the answer is known
tracker.track('game_start');                 // when a round starts
tracker.score({ board: 'default', points: 830, seconds: 64, nickname: 'Mia', wallet: '0x…' });
```

- `app` and `board` have to match the IDs in the settings.
- `game_start` is needed for commissions: only visitors who played count.
- `seconds` is the length of the round. It is needed to sort out impossible results.
- `nickname` and `wallet` are optional. Without a nickname, players appear as "Player 1a2b". Contests with prizes need a wallet address; for children, that of a parent.
- Affiliate links work without further code: the SDK reads `?ref=0x…` from the address.

## 4. Allow the relays

If the game has a Content Security Policy, it has to allow the relays:

```
connect-src 'self' wss://nos.lol wss://relay.primal.net wss://nostr.mom wss://offchain.pub
```

## 5. Check that data arrives

Play a round, then choose "Fetch new data" in the manager. "Open test game" in the settings sends packets without a game.
