# 0011: A key pair for every player

- Status: accepted
- Date: 2026-12-31
- Replaces the part of [0009](0009-public-leaderboard.md) on one key per pseudonym, and extends [0003](0003-encryption.md)

## Context

Until now, a player had to enter a pseudonym and press a button before anything appeared on the public leaderboard. In practice, hardly anybody did, and the leaderboards stayed almost empty. Statistics used a random ID that had nothing to do with the leaderboard, so the owner could not tell which entry belonged to which visit.

Results should get onto the leaderboard without any action by the player. For that, every player needs an identity that exists by itself, can sign Nostr events, and is the same in the statistics. Many players are children, so it must not reveal who they are.

## Options

| Option | For | Against |
| --- | --- | --- |
| **The browser makes a secp256k1 key pair and keeps it in localStorage** | No interaction, is what Nostr needs, no server | Gone when the browser data is deleted, readable by scripts of the same website |
| Passkey | Safe in the device, survives deleted browser data | Asks for a fingerprint or PIN for every signature, and does not support the signatures of Nostr |
| Web Crypto with a key that cannot be exported | A script could use the key but not copy it | Browsers do not offer secp256k1 there. Wrapping the key with one that cannot be exported does not help either: a script that runs in the page can unwrap it |
| Nostr browser extension (NIP-07) | The player brings an existing identity | Hardly any player has one, and it would connect the game with everything else they do on Nostr |
| Account on a server | Works on several devices | Needs a server, a password and personal data |
| Recognizing the device by its features | Survives deleted browser data | Secret tracking, unreliable |

## Decision

**After consent, the SDK makes a key pair for the player. It signs both the statistics and the entries on the public leaderboard.**

### Making and storing it

1. After `consent(true)`, or with the first result on a leaderboard, the SDK draws 32 random bytes from `crypto.getRandomValues`, the random number generator of the browser meant for keys. They are the secret key. The public key is computed from it (secp256k1, signatures as in [NIP-01](https://github.com/nostr-protocol/nips/blob/master/01.md)).
2. The secret key is kept in localStorage under `cm:<game>:keys` and never leaves the browser. If storage is blocked, it only lasts for the visit.
3. Every game has its own key pair, so nobody can follow a player from one game to another.
4. Where several people play at one device, each place gets its own key pair (`player: 0, 1, …`). The first one signs the statistics.
5. Turning the statistics off withdraws the entries, then deletes the key pairs. Whoever agrees again is a new player.

### The name

```
public key (32 bytes) --SHA-256--> first 32 hex digits = player ID in the statistics
                                   first 5 hex digits  = "Player 3f2a9"
```

Game, public leaderboard and manager compute the name with the same code (`src/shared/player.ts`), so it is the same everywhere. A pseudonym is optional and can be changed; it then also appears on entries that are already published. Nobody can choose a pseudonym that looks like a generated name, so nobody can pose as another nameless player.

### Who can connect what

The leaderboard is public, the statistics are not. If the statistics were sent under the same public key, everyone could see when "Turbo Turtle" plays and for how long. Every packet therefore has two layers, as in [NIP-59](https://github.com/nostr-protocol/nips/blob/master/59.md):

```
outside: signed with a throwaway key, new for every page view   <- visible to everyone
  inside, encrypted for the owner: signed with the key of the player   <- only the owner
```

| | Leaderboard name | Visits and events | Both together |
| --- | --- | --- | --- |
| Everyone | yes | no | no |
| Relays | yes | only that packets arrive, and the IP address | by the IP address, if they try |
| Owner | yes | yes | yes |

## Consequences

- Leaderboards fill up without any action. Games have to say so **before** the consent, because results become public.
- Nobody can send statistics or change entries in the name of another player. Results can still be made up ([0006](0006-contests-and-cheating.md)).
- A different browser, a private window or deleted browser data mean a new player. An entry can only be withdrawn from the browser that made it. The owner can hide it.
- Brothers and sisters who use the same browser one after the other share one entry.
- All pages of the same origin can read the key. On `manuelb.github.io`, these are all projects of this account. The key protects nothing but a place on a leaderboard, so this is acceptable. It must never hold money.
- Five characters allow for about a million names. Among 1,200 players, the chance that two of them share a name is about 50 %. They still are two entries, because the full key counts.
- The key pair is a pseudonym, not anonymity. It is personal data under the GDPR and belongs in the privacy notice.
- Packets from older versions of the SDK, with a random ID and without an inner signature, are still accepted. Old entries can still be withdrawn.

## Revisit when

- players want to keep their name on several devices. A passkey could then encrypt the key pair, once per device, or
- browsers offer secp256k1 with keys that cannot be exported.
