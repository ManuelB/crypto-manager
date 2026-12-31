# 0010: Games appear by themselves

- Status: accepted
- Date: 2026-12-30

## Context

Until now, the owner had to add every game with its ID and boards in the settings before any data became visible. The data had long arrived by then. Whoever mistyped an ID saw nothing and got no hint why. At the same time, games were to send many more kinds of events, and nobody should have to set up a view for each of them.

## Options

| Option | For | Against |
| --- | --- | --- |
| **The manager derives games, boards and events from the data** | Nothing to set up, new boards and events are visible at once | Anyone who knows the public key can invent a game |
| Games register once, signed with a key | Invented games are recognizable | A static page cannot keep a secret, so everyone could copy the key |
| Adding games by hand, with a list of unknown IDs to confirm | Nothing appears unasked | The work this is meant to remove |

## Decision

**Everything that arrives is shown.** The settings only add what the data cannot know.

- The list of games consists of the settings, the statistics and the public leaderboards. Games from the settings come first, the others follow in the order they were first seen, so that a game keeps its color in the charts.
- Names are made from the IDs: `space-runner` becomes "Space Runner". They can be changed.
- Limits per board are optional. Without them, every result counts.
- "Hide this game" removes a game from all views, including reports on affiliates. The data stays in the storage, so this can be undone.
- "Activity" knows no particular game. It counts events, summarizes numbers and lists texts, whatever they are called. Only `screen`, `game_start`, `session_start` and `active` have a fixed meaning.
- The address of a game is not taken from the data. Otherwise, someone could smuggle a foreign address into the affiliate links the owner passes on.

## Consequences

- A new game needs nothing but the public key.
- Junk can appear. The manager shows at most 50 games and 100 boards per game, and the chart of visits at most 8 games.
- Boards without limits also accept absurd results. Whoever offers a prize should set limits first and still has to confirm the winners ([0006](0006-contests-and-cheating.md)).
- More events mean more data at the relays and in the browser. The SDK therefore collects for two seconds before it sends.

## Revisit when

- invented games become a nuisance. Then new games could wait for a confirmation.
