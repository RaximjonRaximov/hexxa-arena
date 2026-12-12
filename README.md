# ⬢ Hexxa Arena

**A Hexxagon-style hex strategy game.** Play against an alpha-beta AI or a friend on the same screen. The board is drawn with HTML5 Canvas. A Node.js/Express backend checks every ranked move, plays the AI's replies, keeps Elo ratings and stores full match replays.

![frontend](https://img.shields.io/badge/frontend-HTML5%20Canvas%20%2B%20Web%20Audio-ff8a3d) ![backend](https://img.shields.io/badge/backend-Node.js%20%2F%20Express-3db8ff) ![tests](https://img.shields.io/badge/tests-13%20passing-4ade80)

## How to play

- Select one of your pieces. Then pick a highlighted cell:
  - 🟢 **Green (distance 1): clone.** A new piece appears and the original stays.
  - 🟡 **Yellow (distance 2): jump.** The piece moves and its old cell becomes empty.
- Every enemy piece touching the landing cell **flips** to your colour.
- If a player has **no legal move**, the opponent takes every empty cell.
- The game ends when the board is full or one colour is wiped out. The player with the most pieces wins.

## Features

- 🎮 **Canvas board**: glowing pieces, pulsing move targets, spawn and flip animations, sound made with Web Audio
- 🤖 **AI in 3 levels**: negamax with alpha-beta pruning and ordered moves (Easy depth 1 with noise, Medium depth 2, Hard depth 3)
- 🏆 **Ranked play**: every move is checked on the server, and Elo is calculated against fixed AI ratings (Easy 900, Medium 1200, Hard 1500)
- 🗺 **4 maps**: Classic, Fortress, Open Field, Small Duel
- 🎞 **Replays**: rebuilt from the move list, with a scrubber and auto-play
- 💡 **Hints**, resign, choice of moving first or second, a move log
- 👥 **Hot-seat mode**: two players on one device, runs fully in the browser, with undo
- The same `engine.js` runs in the browser and on the server, so the rules are identical in both places

## Quick start

```bash
git clone https://github.com/RaximjonRaximov/hexxa-arena.git
cd hexxa-arena
npm install
npm run lint
npm test
npm run build
npm start            # → http://localhost:3000
```

### Docker

```bash
docker build -t hexxa-arena .
docker run -p 3000:3000 -v hexxa-data:/app/data hexxa-arena
```

Environment variables: `PORT` (default `3000`) and `DATA_FILE` (default `./data/db.json`).

## REST API

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/health` | Service status |
| GET | `/api/maps` | Available maps (cell and hole counts) |
| GET | `/api/levels` | AI levels with search depth and Elo |
| POST | `/api/games` | `{ name, level, map, color }` starts a ranked game. The AI moves first if `color` is 2 |
| GET | `/api/games/:id` | Game state, move list, scores, result |
| POST | `/api/games/:id/move` | `{ from, to }` as `"q,r"` axial keys. Returns 422 for an illegal move, 409 if it is not your turn or the game is over. The response includes the AI's reply |
| GET | `/api/games/:id/hint` | The move a depth-2 search suggests for you |
| POST | `/api/games/:id/resign` | Resign: counts as a loss and updates Elo |
| GET | `/api/replays` | Last 20 finished games |
| GET | `/api/leaderboard` | Top 25 players by Elo |
| GET | `/api/stats` | Totals and human win rate for each AI level |

```bash
curl -s localhost:3000/api/games -H 'Content-Type: application/json' -d '{"name":"Raximjon","level":"hard"}'
```

## Architecture

```
public/engine.js   # rules, move generation, forfeit logic, alpha-beta AI, seeded RNG, replay (UMD)
public/app.js      # Canvas renderer, input, animations, audio, replay viewer, hot-seat mode
server.js          # Express API: validation, AI replies, Elo, leaderboard, replays
src/store.js       # JSON persistence with atomic writes
test/              # node:test suites for the engine (rules, AI, forfeit) and the HTTP API (full game)
```

Only the move list is stored for each game. The current state is always rebuilt by replaying it through the engine, so a stored game cannot be changed into an illegal position.

## License

MIT © Raximjon Raximov
