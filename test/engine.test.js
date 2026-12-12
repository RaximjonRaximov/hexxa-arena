const test = require('node:test');
const assert = require('node:assert');
const H = require('../public/engine');

test('maps build symmetric boards with 3 pieces each', () => {
  for (const id of Object.keys(H.MAPS)) {
    const s = H.createState(id), sc = H.scores(s);
    assert.deepStrictEqual([sc[1], sc[2]], [3, 3], id);
  }
  assert.strictEqual(Object.keys(H.createState('classic').cells).length, 58);
});

test('clone keeps the source, jump vacates it', () => {
  const s = H.createState('classic');
  const c = H.applyMove(s, { from: '4,-4', to: '3,-3' });
  assert.strictEqual(c.cells['4,-4'], 1); assert.strictEqual(c.cells['3,-3'], 1); assert.strictEqual(c.last.jump, false);
  const j = H.applyMove(s, { from: '4,-4', to: '2,-2' });
  assert.strictEqual(j.cells['4,-4'], 0); assert.strictEqual(j.cells['2,-2'], 1); assert.strictEqual(j.last.jump, true);
  assert.strictEqual(j.turn, 2);
});

test('adjacent enemy pieces flip', () => {
  const s = H.createState('open');
  for (const k in s.cells) s.cells[k] = 0;
  Object.assign(s.cells, { '0,0': 1, '2,0': 2, '2,-1': 2, '-3,0': 2 });
  const n = H.applyMove(s, { from: '0,0', to: '1,0' });
  assert.deepStrictEqual(n.last.flipped.sort(), ['2,-1', '2,0']);
  assert.strictEqual(n.cells['-3,0'], 2);
});

test('illegal moves are rejected', () => {
  const s = H.createState('classic');
  assert.throws(() => H.applyMove(s, { from: '4,0', to: '3,0' })); // opponent's piece
  assert.throws(() => H.applyMove(s, { from: '4,-4', to: '1,-1' })); // distance 3
  assert.throws(() => H.applyMove(s, { from: '4,-4', to: '1,0' })); // hole
});

test('a stuck player forfeits remaining cells to the opponent', () => {
  const s = H.createState('duel');
  for (const k in s.cells) s.cells[k] = 1;
  s.cells['3,-3'] = 2; s.cells['-3,3'] = 0; s.cells['-3,2'] = 0; // blue can't reach the empties
  s.turn = 1;
  const n = H.applyMove(s, { from: '-2,2', to: '-3,3' });
  assert.ok(n.over); assert.strictEqual(n.winner, 1); assert.strictEqual(n.forfeit, 2);
  assert.strictEqual(H.scores(n).empty, 0);
});

test('AI takes the obvious capture and hard beats easy', () => {
  const s = H.createState('open');
  for (const k in s.cells) s.cells[k] = 0;
  Object.assign(s.cells, { '0,0': 1, '2,0': 2, '2,-1': 2, '1,1': 2, '-4,4': 2 });
  const mv = H.bestMove(s, 'hard');
  assert.strictEqual(mv.to, '1,0'); // flips three pieces
  let g = H.createState('duel'), n = 0;
  while (!g.over && n < 300) { g = H.applyMove(g, H.bestMove(g, g.turn === 1 ? 'hard' : 'easy', H.rng(n))); n++; }
  assert.strictEqual(g.winner, 1);
});

test('replay reproduces states deterministically', () => {
  const moves = [{ from: '4,-4', to: '3,-3' }, { from: '4,0', to: '2,0' }];
  const st = H.replay('classic', moves);
  assert.strictEqual(st.length, 3);
  assert.strictEqual(st[2].cells['2,0'], 2); assert.strictEqual(st[2].cells['4,0'], 0);
});
