# 0012: Another relay steps in when one refuses

- Status: accepted
- Date: 2026-12-31
- Extends [0001](0001-storage.md)

## Context

Relays limit how often an address may connect and send. They answer the connection with the HTTP status 429, or say "rate-limited" on an open one. Until now, SDK and manager kept trying the same four relays. If several limit an address at once, for example that of a school, nothing gets through.

Two facts shape the solution:

- **A page cannot see the 429.** Browsers only report that a WebSocket connection has failed, not why ([standard](https://websockets.spec.whatwg.org/#feedback-from-the-protocol)).
- **The SDK had caused part of the traffic itself.** Statistics, leaderboard and unsent entries each had their own connection to every relay, and the one for statistics was closed after eight seconds and opened again for the next event.

## Options

| Option | For | Against |
| --- | --- | --- |
| Wait longer and try the same relay again | Simple | Data arrives late or, for short visits, not at all |
| Always use all relays | Nothing to decide | More traffic for everyone, which is what the limits are against |
| **Use four, and replace each one that refuses by the next** | Normal traffic stays low, nothing is lost | Games and manager could end up on different relays |
| A relay of our own | No foreign limits | A server |

## Decision

**Four relays are in use at a time, out of seven. Whoever refuses is replaced by the next one.**

- The spare ones are relay.snort.social, nostr.bitcoiner.social and purplerelay.com. On 31 December 2026, they accepted and returned statistics and leaderboard entries in a test.
- Refusing means: the connection fails or does not open within ten seconds, or the relay mentions a rate limit. Since the 429 is not visible, every failed connection counts.
- Such a relay is avoided for one minute, after another refusal for two, then four, up to 30. If no other relay is left, it is tried again sooner, after 1 to 30 seconds.
- Everything not yet confirmed is sent to the new relay as well.
- A page has one connection per relay, shared by everything the SDK does. It stays open for a minute after the last event.
- The manager follows the same rule for its live connections. When fetching, it always asks the spare relays too.
- Whoever sets only relays of their own gets no spare ones. The data should then not go elsewhere.

## Consequences

- With four out of seven on each side, game and manager always share at least one relay. A result can still arrive late if this one is slow; fetching finds it in any case.
- Three more operators may see the IP address of players. Privacy notices and Content Security Policies have to name seven relays.
- If the player is offline, all relays seem to refuse. They are tried again after at most 30 seconds.

## Revisit when

- fewer than five of the seven relays work, or
- browsers tell pages why a connection has failed.
