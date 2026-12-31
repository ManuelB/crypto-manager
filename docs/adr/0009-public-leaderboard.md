# 0009: Public leaderboard

- Status: accepted, partly replaced by [0011](0011-player-keys.md): one key per player instead of one per pseudonym, and also for the statistics
- Date: 2026-12-30

## Context

Players want to see how they compare, in the game and right away. The statistics cannot provide that: they are encrypted, and only the owner can open them ([0003](0003-encryption.md)). There should still be no server. Many players are children.

## Options

| Option | For | Against |
| --- | --- | --- |
| **Players publish their results as Nostr events** | Live, works without the owner, no server | Results can be forged, names are visible to everyone |
| The manager publishes a leaderboard made from the statistics | The owner has checked it, signed by one key | Only up to date while the manager is open, only includes players who allowed statistics |
| The game signs the results | Would prove where they come from | A static page cannot keep a secret, so everyone could copy the key |
| Results on Base | Cannot be lost | Costs per entry, and names could never be removed |

## Decision

**Players publish their results themselves, signed with a key that belongs to their pseudonym in this browser.**

- An entry is an addressable event of kind 30711. Its `d` tag is `game:board:period`, its `p` tag the owner's public key. Relays keep only the latest version per key, so a player has one entry per leaderboard, however often they play. I found no established standard for game results, and the kind is not in the [registry](https://github.com/nostr-protocol/registry-of-kinds).
- Every pseudonym has its own key, so brothers and sisters can share a computer. The key is not used for the statistics, so nobody can connect the two.
- Entries expire after 100 days. Players can withdraw them: an empty version replaces the entry, followed by a deletion request (NIP-09). The first step also works on relays that ignore the second.
- The owner can hide players. The manager publishes a signed list of kind 30712, and the SDK leaves out everyone on it.
- Games have to say that the leaderboard is public and ask for a pseudonym instead of a real name.

## Consequences

- It works with the four default relays: in a test, entries were public within a second, hiding took effect at once, and nothing was left after a withdrawal.
- **Anyone can publish any result.** The SDK only drops results outside the limits of the board. Prizes are therefore not based on this leaderboard but on the statistics, and the owner confirms the winners ([0006](0006-contests-and-cheating.md)).
- Two players can choose the same pseudonym. They appear as two entries.
- Hiding works in games with this SDK. The events themselves stay on the relays, and whoever is hidden can start again with a new key.
- Someone could flood a leaderboard with more than 500 entries and push out real ones, because relays only return the newest 500.
- Relays see the IP address of everyone who opens a leaderboard.

## Revisit when

- forged entries become a nuisance. Then the manager could publish a checked leaderboard, or
- a standard for game results becomes common.
