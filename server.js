const express = require('express');
const path = require('path');
const crypto = require('crypto');
const { version } = require('./package.json');
const H = require('./public/engine');
const { createStore } = require('./src/store');

// Elo ratings of the AI opponents players are measured against.
const AI_ELO = { easy: 900, medium: 1200, hard: 1500 };
const NAME_RE = /^[\p{L}\p{N} _.-]{2,20}$/u;

function createApp({ dataFile, now = () => Date.now() } = {}) {
  const store = createStore(dataFile, { games: {}, players: {}, totals: { games: 0, finished: 0, moves: 0 } });
  const db = store.data;
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'Permissions-Policy': 'camera=(), microphone=(), geolocation=()', 'X-Request-Id': crypto.randomUUID() });
    next();
  });
  app.use(express.json({ limit: '50kb' }));
  app.use('/api', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  app.use(express.static(path.join(__dirname, 'public')));

  const view = g => {
    const s = H.replay(g.map, g.moves).pop();
    return { id: g.id, player: g.player, level: g.level, map: g.map, human: g.human, moves: g.moves, createdAt: g.createdAt, finishedAt: g.finishedAt || null, state: s, scores: H.scores(s), result: g.result || null, ratingChange: g.ratingChange ?? null };
  };
  function player(name) { return (db.players[name.toLowerCase()] ||= { name, rating: 1000, wins: 0, losses: 0, draws: 0, games: 0, best: 0 }); }
  function settle(g, s) {
    if (g.result) return;
    const sc = H.scores(s), humanWon = s.winner === g.human, draw = s.winner === 0;
    const p = player(g.player), expected = 1 / (1 + 10 ** ((AI_ELO[g.level] - p.rating) / 400));
    const actual = draw ? 0.5 : humanWon ? 1 : 0;
    const delta = Math.round(32 * (actual - expected));
    p.rating += delta; p.games++; draw ? p.draws++ : humanWon ? p.wins++ : p.losses++;
    p.best = Math.max(p.best, sc[g.human]);
    g.result = draw ? 'draw' : humanWon ? 'win' : 'loss'; g.ratingChange = delta; g.finishedAt = now();
    db.totals.finished++;
  }
  function aiReply(g) {
    let s = H.replay(g.map, g.moves).pop(), ai = null;
    if (!s.over && s.turn !== g.human) {
      const mv = H.bestMove(s, g.level, H.rng(g.seed + g.moves.length));
      g.moves.push({ from: mv.from, to: mv.to }); db.totals.moves++;
      s = H.applyMove(s, mv);
      ai = { from: mv.from, to: mv.to, jump: mv.jump, eval: mv.score, nodes: mv.nodes };
    }
    if (s.over) settle(g, s);
    return ai;
  }

  app.get('/api/health', (req, res) => res.json({ status: 'ok', service: 'hexxa-arena', version, runtime: process.version, uptime: Math.floor(process.uptime()), games: Object.keys(db.games).length }));
  app.get('/api/maps', (req, res) => res.json({ maps: Object.entries(H.MAPS).map(([id, m]) => { const s = H.createState(id); return { id, name: m.name, radius: m.radius, cells: Object.keys(s.cells).length, holes: m.holes.length }; }) }));
  app.get('/api/levels', (req, res) => res.json({ levels: Object.entries(H.LEVELS).map(([id, l]) => ({ id, depth: l.depth, elo: AI_ELO[id] })) }));

  app.post('/api/games', (req, res) => {
    const { name, level = 'medium', map = 'classic', color = 1 } = req.body || {};
    if (typeof name !== 'string' || !NAME_RE.test(name.trim())) return res.status(400).json({ error: 'name must be 2-20 letters, digits, spaces, _ . -' });
    if (!H.LEVELS[level]) return res.status(400).json({ error: 'level must be easy, medium or hard' });
    if (!H.MAPS[map]) return res.status(400).json({ error: 'unknown map' });
    if (color !== 1 && color !== 2) return res.status(400).json({ error: 'color must be 1 (moves first) or 2' });
    const id = crypto.randomBytes(6).toString('base64url');
    const g = db.games[id] = { id, player: name.trim(), level, map, human: color, seed: crypto.randomInt(1e9), moves: [], createdAt: now() };
    db.totals.games++;
    player(g.player);
    const ai = aiReply(g); // AI opens when the human chose to move second
    store.save();
    res.status(201).json({ ...view(g), ai });
  });

  app.get('/api/games/:id', (req, res) => {
    const g = db.games[req.params.id];
    if (!g) return res.status(404).json({ error: 'game not found' });
    res.json(view(g));
  });

  app.post('/api/games/:id/move', (req, res) => {
    const g = db.games[req.params.id];
    if (!g) return res.status(404).json({ error: 'game not found' });
    const { from, to } = req.body || {};
    const s = H.replay(g.map, g.moves).pop();
    if (s.over) return res.status(409).json({ error: 'game is over' });
    if (s.turn !== g.human) return res.status(409).json({ error: 'not your turn' });
    if (typeof from !== 'string' || typeof to !== 'string' || !H.isLegal(s, { from, to })) return res.status(422).json({ error: 'illegal move' });
    g.moves.push({ from, to }); db.totals.moves++;
    const after = H.applyMove(s, { from, to });
    const human = after.last;
    const ai = after.over ? (settle(g, after), null) : aiReply(g);
    store.save();
    res.json({ ...view(g), human, ai });
  });

  app.post('/api/games/:id/resign', (req, res) => {
    const g = db.games[req.params.id];
    if (!g) return res.status(404).json({ error: 'game not found' });
    if (g.result) return res.status(409).json({ error: 'game is over' });
    const s = H.replay(g.map, g.moves).pop();
    settle(g, { ...s, over: true, winner: 3 - g.human }); g.result = 'loss'; g.resigned = true;
    store.save();
    res.json(view(g));
  });

  // Hint: what the hard AI would play for the human.
  app.get('/api/games/:id/hint', (req, res) => {
    const g = db.games[req.params.id];
    if (!g) return res.status(404).json({ error: 'game not found' });
    const s = H.replay(g.map, g.moves).pop();
    if (s.over || s.turn !== g.human) return res.status(409).json({ error: 'no hint available' });
    const mv = H.bestMove(s, 'medium', H.rng(1));
    res.json({ from: mv.from, to: mv.to, jump: mv.jump });
  });

  app.get('/api/replays', (req, res) => {
    const list = Object.values(db.games).filter(g => g.result).sort((a, b) => b.finishedAt - a.finishedAt).slice(0, 20)
      .map(g => { const sc = H.scores(H.replay(g.map, g.moves).pop()); return { id: g.id, player: g.player, level: g.level, map: g.map, result: g.result, moves: g.moves.length, score: `${sc[g.human]}–${sc[3 - g.human]}`, finishedAt: g.finishedAt }; });
    res.json({ replays: list });
  });

  app.get('/api/leaderboard', (req, res) => {
    res.json({ players: Object.values(db.players).filter(p => p.games > 0).sort((a, b) => b.rating - a.rating || b.wins - a.wins).slice(0, 25) });
  });
  app.get('/api/stats', (req, res) => {
    const fin = Object.values(db.games).filter(g => g.result);
    const byLevel = {}; for (const l of Object.keys(H.LEVELS)) { const gs = fin.filter(g => g.level === l); byLevel[l] = { games: gs.length, humanWinRate: gs.length ? +(gs.filter(g => g.result === 'win').length / gs.length).toFixed(2) : null }; }
    res.json({ ...db.totals, players: Object.keys(db.players).length, byLevel });
  });

  app.use('/api', (req, res) => res.status(404).json({ error: 'API endpoint not found' }));

  app.use((err, req, res, next) => {
    if (err instanceof SyntaxError && err.status === 400 && err.type === 'entity.parse.failed') return res.status(400).json({ error: 'invalid JSON body' });
    next(err);
  });

  app.locals.flush = () => store.flush();
  return app;
}

if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  createApp({ dataFile: process.env.DATA_FILE || path.join(__dirname, 'data', 'db.json') }).listen(PORT, () => console.log(`Hexxa Arena running at http://localhost:${PORT}`));
}
module.exports = { createApp };
