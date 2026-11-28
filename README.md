# Did the Chiefs Lose?

**A one-question site: did the Kansas City Chiefs lose their last game?**

[![Live](https://img.shields.io/badge/live-DidTheChiefsLose.com-brightgreen)](https://didthechiefslose.com)
[![Cloudflare Pages](https://img.shields.io/badge/hosted-Cloudflare%20Pages-F38020)](https://didthechiefslose.com)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)

Live at [DidTheChiefsLose.com](https://didthechiefslose.com).

A huge YES / NO / TIE / LIVE / WAIT, a one-line recap, and a dark-mode scoreboard with quarter-by-quarter scores. No framework, no bundler, no dependencies.

## Features

- Live score while the game is underway, or the final result of the last completed game
- Quarter-by-quarter scoreboard with team records and logos
- Recent and upcoming games, plus season record and standing
- Works as a plain static site, or with an optional Cloudflare Pages Function at `/api/chiefs`

## Project structure

```
did-the-chiefs-lose/
├── index.html              # Entry point
├── styles.css              # Layout and theme
├── app.js                  # Score loading and UI
├── favicon.svg             # Icon
├── functions/api/chiefs.js # Optional Cloudflare Pages Function (GET /api/chiefs)
├── LICENSE                 # MIT
└── README.md
```

## Quick start

From the repo root:

```bash
python3 -m http.server 4173
# or: npx serve .
```

Open http://localhost:4173. A plain static server has no `/api/chiefs`, so the page talks to ESPN directly from the browser.

## Deploy

Import the repo on Cloudflare Pages. Leave the build command empty, set the output directory to `/` (the repo root), and choose no framework. `functions/api/chiefs.js` is picked up automatically and becomes `GET /api/chiefs`.

On any other static host, publish the repo root with no build step. The site still works through the browser ESPN request, plus a saved result if the network is down. The `functions/` folder is ignored.

Scores come from ESPN's public site API (no key required):

- `https://site.api.espn.com/apis/site/v2/sports/football/nfl/teams/kc/schedule`
- `https://site.api.espn.com/apis/site/v2/sports/football/nfl/summary?event=<eventId>`

The page tries `/api/chiefs` first (cached for 30 seconds), then ESPN directly, then a saved final result if both are unreachable.

## License

[MIT](./LICENSE)
