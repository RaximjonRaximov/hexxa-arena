/* Hexxa Arena engine — Hexxagon-style rules on an axial hex grid (UMD: browser + Node).
 * A move goes from your piece to an empty cell at distance 1 (clone: the source stays) or 2 (jump: the source empties).
 * Every enemy piece adjacent to the destination flips to your colour.
 * A player with no legal move forfeits the rest of the board: the opponent takes every empty cell.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Hexxa = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
  const key = (q, r) => q + ',' + r;
  const unkey = k => k.split(',').map(Number);
  const dist = (a, b) => (Math.abs(a[0] - b[0]) + Math.abs(a[0] + a[1] - b[0] - b[1]) + Math.abs(a[1] - b[1])) / 2;

  // Maps: radius + holes (blocked cells) + starting pieces at the 6 corners (alternating P1/P2).
  const MAPS = {
    classic: { name: 'Classic', radius: 4, holes: [[1, 0], [-1, 1], [0, -1]] },
    fortress: { name: 'Fortress', radius: 4, holes: [[0, 0], [2, -2], [-2, 2], [2, 0], [-2, 0], [0, 2], [0, -2]] },
    open: { name: 'Open Field', radius: 4, holes: [] },
    duel: { name: 'Small Duel', radius: 3, holes: [[0, 0]] },
  };

  function createState(mapId = 'classic') {
    const m = MAPS[mapId];
    if (!m) throw new Error('Unknown map ' + mapId);
    const R = m.radius, cells = {};
    for (let q = -R; q <= R; q++) for (let r = Math.max(-R, -q - R); r <= Math.min(R, -q + R); r++) cells[key(q, r)] = 0;
    for (const [q, r] of m.holes) delete cells[key(q, r)];
    const corners = [[R, -R], [R, 0], [0, R], [-R, R], [-R, 0], [0, -R]];
    corners.forEach(([q, r], i) => { cells[key(q, r)] = i % 2 === 0 ? 1 : 2; });
    return { map: mapId, cells, turn: 1, moveNo: 0, over: false, winner: null, passes: 0 };
  }
  const clone = s => ({ ...s, cells: { ...s.cells } });
  const count = (s, p) => { let n = 0; for (const k in s.cells) if (s.cells[k] === p) n++; return n; };
  const scores = s => ({ 1: count(s, 1), 2: count(s, 2), empty: count(s, 0) });

  // Cached neighbour rings per map.
  const ringCache = {};
  function rings(s) {
    const id = s.map + ':' + Object.keys(s.cells).length;
    if (ringCache[id]) return ringCache[id];
    const out = {};
    for (const k in s.cells) {
      const a = unkey(k), r1 = [], r2 = [];
      for (const k2 in s.cells) { if (k2 === k) continue; const d = dist(a, unkey(k2)); if (d === 1) r1.push(k2); else if (d === 2) r2.push(k2); }
      out[k] = { r1, r2 };
    }
    return (ringCache[id] = out);
  }

  // Legal moves; clones are deduped by destination (any clone source gives the same result).
  function legalMoves(s, player = s.turn) {
    const R = rings(s), moves = [], cloneTo = new Set();
    for (const k in s.cells) {
      if (s.cells[k] !== player) continue;
      for (const t of R[k].r1) if (s.cells[t] === 0 && !cloneTo.has(t)) { cloneTo.add(t); moves.push({ from: k, to: t, jump: false }); }
      for (const t of R[k].r2) if (s.cells[t] === 0) moves.push({ from: k, to: t, jump: true });
    }
    return moves;
  }
  function isLegal(s, mv) {
    if (s.over || !(mv.from in s.cells) || !(mv.to in s.cells)) return false;
    if (s.cells[mv.from] !== s.turn || s.cells[mv.to] !== 0) return false;
    const d = dist(unkey(mv.from), unkey(mv.to));
    return d === 1 || d === 2;
  }

  function applyMove(s, mv) {
    if (!isLegal(s, mv)) throw new Error('Illegal move');
    const n = clone(s), p = s.turn, o = 3 - p;
    const jump = dist(unkey(mv.from), unkey(mv.to)) === 2;
    if (jump) n.cells[mv.from] = 0;
    n.cells[mv.to] = p;
    const flipped = [];
    for (const t of rings(s)[mv.to].r1) if (n.cells[t] === o) { n.cells[t] = p; flipped.push(t); }
    n.moveNo++;
    n.turn = o;
    n.last = { from: mv.from, to: mv.to, jump, flipped, player: p };
    resolveEnd(n);
    return n;
  }

  function resolveEnd(n) {
    const sc = scores(n);
    if (sc[1] === 0 || sc[2] === 0 || sc.empty === 0) return finish(n);
    if (legalMoves(n, n.turn).length === 0) {
      // Stuck player forfeits: the opponent claims every remaining empty cell.
      const o = 3 - n.turn;
      for (const k in n.cells) if (n.cells[k] === 0) n.cells[k] = o;
      n.forfeit = n.turn;
      return finish(n);
    }
  }
  function finish(n) {
    const sc = scores(n);
    n.over = true;
    n.winner = sc[1] > sc[2] ? 1 : sc[2] > sc[1] ? 2 : 0;
    return n;
  }

  // ---------- AI: alpha-beta negamax with move ordering ----------
  function evaluate(s, p) {
    if (s.over) return s.winner === p ? 10000 : s.winner === 0 ? 0 : -10000;
    return count(s, p) - count(s, 3 - p);
  }
  function gain(s, mv) {
    const o = 3 - s.turn; let g = mv.jump ? 0 : 1;
    for (const t of rings(s)[mv.to].r1) if (s.cells[t] === o) g += 2;
    return g;
  }
  function negamax(s, depth, alpha, beta, stats) {
    stats.nodes++;
    if (depth === 0 || s.over) return evaluate(s, s.turn);
    const moves = legalMoves(s).map(m => ({ m, g: gain(s, m) })).sort((a, b) => b.g - a.g);
    let best = -Infinity;
    for (const { m } of moves.slice(0, depth >= 3 ? 18 : 40)) {
      const v = -negamax(applyMove(s, m), depth - 1, -beta, -alpha, stats);
      if (v > best) best = v;
      if (best > alpha) alpha = best;
      if (alpha >= beta) break;
    }
    return best;
  }
  const LEVELS = { easy: { depth: 1, noise: 2.5 }, medium: { depth: 2, noise: 0.4 }, hard: { depth: 3, noise: 0 } };
  function bestMove(s, level = 'medium', rng = Math.random) {
    const cfg = LEVELS[level] || LEVELS.medium;
    const moves = legalMoves(s);
    if (!moves.length) return null;
    const stats = { nodes: 0 };
    let best = null, bestV = -Infinity;
    const ordered = moves.map(m => ({ m, g: gain(s, m) })).sort((a, b) => b.g - a.g).map(x => x.m);
    for (const m of ordered) {
      const v = -negamax(applyMove(s, m), cfg.depth - 1, -Infinity, Infinity, stats) + (rng() - 0.5) * 2 * cfg.noise;
      if (v > bestV) { bestV = v; best = m; }
    }
    return { from: best.from, to: best.to, jump: best.jump, score: Math.round(bestV * 10) / 10, nodes: stats.nodes };
  }

  // Seeded RNG (mulberry32) for reproducible AI games.
  function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

  // Rebuild every state from a move list (used for replays and server validation).
  function replay(mapId, moves) {
    const states = [createState(mapId)];
    for (const mv of moves) states.push(applyMove(states[states.length - 1], mv));
    return states;
  }

  return { MAPS, LEVELS, DIRS, key, unkey, dist, createState, legalMoves, isLegal, applyMove, scores, bestMove, evaluate, replay, rng };
});
