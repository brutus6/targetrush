# Target Rush

Two fast brain games with the same look:

- **Numbers:** six number tiles, a three-digit target, 30 seconds. Combine with + − × ÷ (whole, positive answers only).
- **Letters (Word Rush):** pick vowels and consonants to get nine letters, then find the longest word.
- **Friends (live multiplayer):** host a room with a 5-character code, pick Numbers / Letters / Mix, rounds and clock. Players take turns picking; closest answer wins each round, with live lock-in alerts and standings.
- **Conundrum:** unscramble one nine-letter word (daily puzzle or a run of five). Faster solves score more; hints cost 1,000 each.

**Play:** https://brutus6.github.io/targetrush/

- **Daily Target**: the same puzzle for everyone each day, always solvable, with a shareable result.
- **Quick Game**: 5 rounds; pick how many big numbers (25/50/75/100) you want.
- After every round the built-in solver shows how it could be done (or the closest possible).
- Clock: 30s, 60s or relaxed. Works offline and can be added to your home screen.

Plain HTML/CSS/JS, no build step. `solver.js` runs in a Web Worker.

Scoring is GeoGuessr-style: up to 5,000 points a round, sliding smoothly with how close you get.

## Word list
`words.txt` is built from SCOWL/ESDB (British -ise and -ize spellings, size 60) by `build_words.py`. Copyright 2000-2026 Kevin Atkinson; the full notice is at the top of `words.txt`.

## Multiplayer
`mp.js` uses MQTT over WebSockets (public broker `broker.emqx.io`, fallback HiveMQ) via the bundled `mqtt.min.js` (MIT, see `MQTT-LICENSE.md`). The host's browser is the referee and broadcasts the room state; there is no server of our own.

## Install
It's a PWA: use the **Install the app** button on the home screen.
