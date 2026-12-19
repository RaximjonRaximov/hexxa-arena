const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const H = require('../public/engine');
const { createApp } = require('../server');

const dataFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hexxa-')), 'db.json');
const app = createApp({ dataFile });
let server, base;
const post = (u, b) => fetch(base + u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b ?? {}) });
const get = u => fetch(base + u).then(r => r.json());

test.before(() => new Promise(r => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); }));
test.after(() => server.close());

test('health, maps and levels', async () => {
  const health = await fetch(base + '/api/health');
  assert.strictEqual(health.headers.get('cache-control'), 'no-store');
  assert.strictEqual(health.headers.get('x-content-type-options'), 'nosniff');
  assert.strictEqual(health.headers.get('x-frame-options'), 'DENY');
  assert.strictEqual(health.headers.get('referrer-policy'), 'no-referrer');
  assert.strictEqual(health.headers.get('permissions-policy'), 'camera=(), microphone=(), geolocation=()');
  assert.match(health.headers.get('x-request-id'), /^[0-9a-f-]{36}$/);
  assert.strictEqual(health.headers.get('x-powered-by'), null);
  const healthBody = await health.json();
  assert.strictEqual(healthBody.status, 'ok');
  assert.strictEqual(healthBody.version, require('../package.json').version);
  assert.strictEqual(healthBody.runtime, process.version);
  assert.ok(Number.isInteger(healthBody.uptime) && healthBody.uptime >= 0);
  const missing = await fetch(base + '/api/not-real');
  assert.strictEqual(missing.status, 404);
  assert.deepStrictEqual(await missing.json(), { error: 'API endpoint not found' });
  assert.strictEqual((await get('/api/maps')).maps.length, 4);
  assert.deepStrictEqual((await get('/api/levels')).levels.map(l => l.elo), [900, 1200, 1500]);
});

test('validates new game input', async () => {
  assert.strictEqual((await post('/api/games', { name: 'x' })).status, 400);
  assert.strictEqual((await post('/api/games', { name: 'Ali', level: 'god' })).status, 400);
  assert.strictEqual((await post('/api/games', { name: 'Ali', map: 'moon' })).status, 400);
  assert.strictEqual((await post('/api/games', { name: '<script>' })).status, 400);
  const malformed = await fetch(base + '/api/games', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"name":' });
  assert.strictEqual(malformed.status, 400);
  assert.deepStrictEqual(await malformed.json(), { error: 'invalid JSON body' });
});

test('AI opens when the human plays second', async () => {
  const g = await (await post('/api/games', { name: 'Second', color: 2 })).json();
  assert.strictEqual(g.moves.length, 1);
  assert.ok(g.ai); assert.strictEqual(g.state.turn, 2);
});

test('server validates moves and replies with an AI move', async () => {
  const g = await (await post('/api/games', { name: 'Raximjon', level: 'easy', map: 'classic' })).json();
  assert.strictEqual((await post(`/api/games/${g.id}/move`, { from: '4,0', to: '3,0' })).status, 422); // not my piece
  const r = await (await post(`/api/games/${g.id}/move`, { from: '4,-4', to: '3,-3' })).json();
  assert.strictEqual(r.moves.length, 2);
  assert.strictEqual(r.human.to, '3,-3');
  assert.ok(r.ai && r.ai.nodes > 0);
  assert.strictEqual(r.state.turn, 1);
  const hint = await get(`/api/games/${g.id}/hint`);
  assert.ok(H.isLegal(r.state, hint));
});

test('a full game finishes, updates Elo, leaderboard and replays', async () => {
  let g = await (await post('/api/games', { name: 'Bot Player', level: 'easy', map: 'duel' })).json();
  let n = 0;
  while (!g.result && n < 200) {
    const mv = H.bestMove(g.state, 'hard', H.rng(n++));
    g = await (await post(`/api/games/${g.id}/move`, { from: mv.from, to: mv.to })).json();
  }
  assert.strictEqual(g.result, 'win');
  assert.ok(g.ratingChange > 0);
  assert.strictEqual((await post(`/api/games/${g.id}/move`, { from: 'a', to: 'b' })).status, 409);
  const lb = await get('/api/leaderboard');
  assert.strictEqual(lb.players[0].name, 'Bot Player');
  assert.strictEqual(lb.players[0].rating, 1000 + g.ratingChange);
  const rp = await get('/api/replays');
  assert.strictEqual(rp.replays[0].id, g.id);
  const full = await get(`/api/games/${g.id}`);
  assert.strictEqual(H.replay(full.map, full.moves).pop().winner, full.human);
});

test('resign records a loss and data persists to disk', async () => {
  const g = await (await post('/api/games', { name: 'Quitter', level: 'hard' })).json();
  const r = await (await post(`/api/games/${g.id}/resign`)).json();
  assert.strictEqual(r.result, 'loss'); assert.ok(r.ratingChange < 0);
  assert.strictEqual((await post(`/api/games/${g.id}/resign`)).status, 409);
  const stats = await get('/api/stats');
  assert.ok(stats.finished >= 2);
  app.locals.flush();
  const disk = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
  assert.ok(disk.games[g.id]); assert.ok(disk.players.quitter);
});
