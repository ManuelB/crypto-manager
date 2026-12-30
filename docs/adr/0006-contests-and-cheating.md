# 0006: Contests and cheating

- Status: accepted
- Date: 2026-12-30

## Context

At the end of a month a smart contract pays whoever sent the most traffic (100 €) or scored the most points in Body Move Ninja (10 €). Scores and visits come from other people's browsers. A contract cannot see them, and nobody can prove that a score was really played: whoever knows the public key from the game can send any packet.

## Options

| Option | Assessment |
| --- | --- |
| The contract pays automatically based on reported scores | Whoever writes a script wins. Unacceptable with money at stake |
| An oracle network confirms the scores | It only confirms that the number was reported, not that it was earned |
| A game server replays every round | Would really help, but needs a server and deterministic games. Movement by camera cannot be replayed |
| **The admin confirms the winners** | Needs trust in the admin, but puts a human in front of the money |

## Decision

**The contract holds the prize money, the admin names the winners.**

- Whoever creates a contest pays in the prize money at once. Rules, prizes and end are public and can never be changed.
- Before the end nobody can withdraw anything. After it, only the organizer can name the winners, exactly once.
- If nobody has won, the organizer gets the money back 30 days after the end. An organizer who does not pay is thus visible to everyone.
- Every payout carries the CID of the archive that it is based on ([0001](0001-storage.md)).
- The app sorts out impossible results (too many points, too short a round) and shows them with a reason. Before paying, the admin can exclude winners.
- An affiliate only gets credit for visitors who were active for 30 seconds and played, once per visitor and month, up to a limit.

## Consequences

- Participants can check that the money exists. They have to trust the admin to judge fairly.
- Rough forgeries are filtered out, clever ones are not. A forger who sends plausible values looks like a good player. **The higher the prize, the more closely results have to be checked.** The commission limit per affiliate and month (50 €) contains the damage.
- Children have no wallet. Prizes go to the address of a parent, which the parent enters in the game.
- Contests with prizes for children raise questions about consent, rules of participation and taxes. They have to be settled before the first contest with real money; this record does not answer them.

## Revisit when

- a prize attracts forgers, or
- the games get a server that can check rounds.
