/* Hexxa Arena client: Canvas renderer, input, animations, Web Audio, server-ranked play and local hot-seat. */
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const cv = $('#board'), ctx = cv.getContext('2d');
const COLORS = { 1: '#ff8a3d', 2: '#3db8ff' };
const S = { mode: 'ai', level: 'medium', color: 1, map: 'classic', game: null, history: [], state: null, sel: null, targets: [], anims: {}, busy: false, replay: null, hint: null, sound: true, names: { 1: 'You', 2: 'AI' } };

// ---------- Audio ----------
let actx;
function tone(freq, dur = 0.12, type = 'sine', vol = 0.15, delay = 0) {
  if (!S.sound) return;
  try {
    actx ||= new (window.AudioContext || window.webkitAudioContext)();
    const t = actx.currentTime + delay, o = actx.createOscillator(), g = actx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t); o.frequency.exponentialRampToValueAtTime(freq * 1.5, t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(actx.destination); o.start(t); o.stop(t + dur);
  } catch (_) {}
}
const sfx = {
  select: () => tone(520, 0.06, 'triangle', 0.08),
  clone: () => tone(330, 0.12, 'sine'),
  jump: () => { tone(260, 0.1, 'square', 0.06); tone(390, 0.1, 'square', 0.06, 0.08); },
  flip: n => { for (let i = 0; i < n; i++) tone(600 + i * 90, 0.08, 'triangle', 0.08, 0.06 + i * 0.05); },
  win: () => [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.2, 'triangle', 0.12, i * 0.12)),
  lose: () => [392, 330, 262].forEach((f, i) => tone(f, 0.25, 'sawtooth', 0.06, i * 0.15)),
  bad: () => tone(140, 0.12, 'sawtooth', 0.06),
};

// ---------- Layout ----------
let layout = { size: 30, cx: 0, cy: 0 };
function resize() {
  const r = cv.parentElement.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
  cv.width = r.width * dpr; cv.height = r.height * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const R = Hexxa.MAPS[S.state ? S.state.map : S.map].radius;
  layout.size = Math.min(r.width / (Math.sqrt(3) * (2 * R + 1) + 1), r.height / (3 * R + 3.2));
  layout.cx = r.width / 2; layout.cy = r.height / 2;
}
const toPx = k => { const [q, r] = Hexxa.unkey(k); return [layout.cx + layout.size * Math.sqrt(3) * (q + r / 2), layout.cy + layout.size * 1.5 * r]; };
function hexPath(x, y, s) { ctx.beginPath(); for (let i = 0; i < 6; i++) { const a = Math.PI / 180 * (60 * i - 30); ctx[i ? 'lineTo' : 'moveTo'](x + s * Math.cos(a), y + s * Math.sin(a)); } ctx.closePath(); }
function cellAt(mx, my) {
  if (!S.state) return null;
  let best = null, bd = Infinity;
  for (const k in S.state.cells) { const [x, y] = toPx(k), d = (x - mx) ** 2 + (y - my) ** 2; if (d < bd) { bd = d; best = k; } }
  return bd < (layout.size * 0.95) ** 2 ? best : null;
}

// ---------- Render loop ----------
function draw(t) {
  const w = cv.width / (window.devicePixelRatio || 1), h = cv.height / (window.devicePixelRatio || 1);
  ctx.clearRect(0, 0, w, h);
  const st = S.state;
  if (st) {
    const s = layout.size, tset = new Map(S.targets.map(m => [m.to, m.jump]));
    for (const k in st.cells) {
      const [x, y] = toPx(k), v = st.cells[k];
      hexPath(x, y, s * 0.94);
      const grad = ctx.createLinearGradient(x, y - s, x, y + s); grad.addColorStop(0, '#1d2240'); grad.addColorStop(1, '#141830');
      ctx.fillStyle = grad; ctx.fill();
      ctx.lineWidth = 1.5; ctx.strokeStyle = '#2b3157'; ctx.stroke();
      if (tset.has(k)) {
        const pulse = 0.5 + 0.5 * Math.sin(t / 180);
        hexPath(x, y, s * 0.86); ctx.fillStyle = tset.get(k) ? `rgba(250,204,21,${0.12 + pulse * 0.15})` : `rgba(74,222,128,${0.15 + pulse * 0.2})`; ctx.fill();
        ctx.strokeStyle = tset.get(k) ? '#facc15' : '#4ade80'; ctx.lineWidth = 2; ctx.stroke();
      }
      if (st.last && (k === st.last.to || k === st.last.from)) { hexPath(x, y, s * 0.94); ctx.strokeStyle = '#ffffff55'; ctx.lineWidth = 2; ctx.stroke(); }
      if (S.hint && (k === S.hint.from || k === S.hint.to)) { hexPath(x, y, s * 0.8); ctx.setLineDash([5, 4]); ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke(); ctx.setLineDash([]); }
      if (v) drawPiece(k, x, y, s, v, t);
      if (k === S.sel) { hexPath(x, y, s * 0.94); ctx.strokeStyle = '#fff'; ctx.lineWidth = 3; ctx.stroke(); }
    }
  }
  requestAnimationFrame(draw);
}
function drawPiece(k, x, y, s, v, t) {
  const a = S.anims[k]; let scale = 1, color = COLORS[v];
  if (a) {
    const p = Math.min(1, (t - a.t0) / a.dur);
    if (p >= 1) delete S.anims[k];
    else if (p < 0) { if (a.from) color = COLORS[a.from]; else return; }
    else if (a.kind === 'spawn') scale = easeOutBack(p);
    else if (a.kind === 'flip') { scale = Math.abs(Math.cos(p * Math.PI)); if (p < 0.5) color = COLORS[a.from]; }
  }
  const r = s * 0.58 * scale;
  if (r <= 0.5) return;
  ctx.save(); ctx.shadowColor = color; ctx.shadowBlur = 16;
  const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.35, r * 0.1, x, y, r); g.addColorStop(0, '#fff'); g.addColorStop(0.25, color); g.addColorStop(1, shade(color));
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = g; ctx.fill(); ctx.restore();
}
const easeOutBack = p => 1 + 2.7 * (p - 1) ** 3 + 1.7 * (p - 1) ** 2;
const shade = hex => '#' + hex.slice(1).match(/../g).map(c => Math.floor(parseInt(c, 16) * 0.45).toString(16).padStart(2, '0')).join('');

function animateMove(last, delay = 0) {
  if (!last) return;
  const now = performance.now() + delay;
  S.anims[last.to] = { kind: 'spawn', t0: now, dur: 260 };
  last.flipped.forEach((k, i) => { S.anims[k] = { kind: 'flip', t0: now + 160 + i * 60, dur: 320, from: 3 - last.player }; });
  setTimeout(() => { last.jump ? sfx.jump() : sfx.clone(); if (last.flipped.length) sfx.flip(last.flipped.length); }, delay);
}

// ---------- UI state ----------
function setState(st, { animate = true, delay = 0 } = {}) {
  S.state = st; S.sel = null; S.targets = []; S.hint = null;
  if (animate && st.last) animateMove(st.last, delay);
  renderHud();
}
function renderHud() {
  const st = S.state; if (!st) return;
  const sc = Hexxa.scores(st), total = sc[1] + sc[2] + sc.empty;
  $('#s1').textContent = sc[1]; $('#s2').textContent = sc[2];
  $('#bar1').style.width = (sc[1] / total * 100) + '%'; $('#bar2').style.width = (sc[2] / total * 100) + '%';
  $('#n1').textContent = S.names[1]; $('#n2').textContent = S.names[2];
  const status = $('#status');
  status.setAttribute('aria-busy', String(S.busy));
  if (S.replay) status.textContent = `Replay · move ${S.replay.i}/${S.replay.states.length - 1}`;
  else if (st.over) status.innerHTML = st.winner ? `<b style="color:${COLORS[st.winner]}">${esc(S.names[st.winner])}</b> wins ${Math.max(sc[1], sc[2])}–${Math.min(sc[1], sc[2])}${st.forfeit ? ' (opponent had no moves)' : ''}` : `Draw ${sc[1]}–${sc[2]}`;
  else if (S.busy) status.textContent = '🤖 AI is thinking…';
  else status.innerHTML = `<b style="color:${COLORS[st.turn]}">${esc(S.names[st.turn])}</b> to move`;
  const log = $('#log');
  log.innerHTML = S.history.slice(1).map((h, i) => `<li class="c${h.last.player}">${i + 1}. ${h.last.jump ? '⤳' : '+'} ${h.last.from} → ${h.last.to}${h.last.flipped.length ? ` ×${h.last.flipped.length}` : ''}</li>`).join('');
  log.scrollTop = log.scrollHeight;
  const myTurn = !st.over && !S.busy && !S.replay && (S.mode === 'local' || st.turn === S.color);
  $('#hint').disabled = !(S.mode === 'ai' && S.game && myTurn);
  $('#resign').disabled = !(S.mode === 'ai' && S.game && !st.over);
  $('#undo').disabled = !(S.mode === 'local' && S.history.length > 1 && !S.replay);
}
function showBanner(title, sub) { $('#banner-title').textContent = title; $('#banner-sub').textContent = sub; $('#banner').classList.remove('hidden'); }
const toast = m => { const t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2400); };
async function api(url, body) {
  const r = await fetch(url, body !== undefined ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || r.statusText);
  return d;
}

// ---------- Game flow ----------
async function start() {
  $('#banner').classList.add('hidden'); exitReplay();
  S.map = $('#map').value;
  if (S.mode === 'local') {
    S.game = null; S.names = { 1: 'Orange', 2: 'Blue' };
    const st = Hexxa.createState(S.map); S.history = [st]; resize(); setState(st, { animate: false }); return;
  }
  const name = $('#name').value.trim();
  if (name.length < 2) { toast('Enter your name (2+ characters) for ranked play'); $('#name').focus(); return; }
  localStorage.setItem('hexxa-name', name);
  try {
    S.busy = true;
    const g = await api('/api/games', { name, level: S.level, map: S.map, color: S.color });
    S.game = g; S.names = { [g.human]: name, [3 - g.human]: `AI · ${g.level}` };
    S.history = Hexxa.replay(g.map, g.moves);
    resize(); setState(S.history[0], { animate: false });
    S.busy = false;
    if (g.moves.length) setState(S.history[S.history.length - 1], { delay: 250 });
    renderHud();
  } catch (e) { S.busy = false; toast('⚠ ' + e.message); }
}
async function play(mv) {
  const st = S.state;
  const next = Hexxa.applyMove(st, mv);
  S.history.push(next); setState(next);
  if (S.mode === 'local') { if (next.over) endGame(next); return; }
  S.busy = true; renderHud();
  try {
    const t0 = performance.now();
    const g = await api(`/api/games/${S.game.id}/move`, mv);
    await new Promise(r => setTimeout(r, Math.max(0, 450 - (performance.now() - t0)))); // let the human's flips play out
    S.game = g; S.busy = false;
    S.history = Hexxa.replay(g.map, g.moves);
    const fin = S.history[S.history.length - 1];
    setState(fin, { animate: !!g.ai });
    if (fin.over) endGame(fin, g);
  } catch (e) { S.busy = false; toast('⚠ ' + e.message); S.history.pop(); setState(st, { animate: false }); }
}
function endGame(st, g) {
  const sc = Hexxa.scores(st);
  setTimeout(() => {
    if (S.mode === 'local') { showBanner(st.winner ? `${S.names[st.winner]} wins!` : 'Draw!', `${sc[1]} – ${sc[2]}`); sfx.win(); return; }
    const res = g.result, d = g.ratingChange;
    showBanner(res === 'win' ? '🏆 Victory!' : res === 'draw' ? '🤝 Draw' : '💀 Defeat', `${sc[g.human]} – ${sc[3 - g.human]} · rating ${d >= 0 ? '+' : ''}${d}`);
    res === 'win' ? sfx.win() : sfx.lose();
    loadRanks(); loadReplays();
  }, 700);
}

cv.addEventListener('click', e => {
  const st = S.state; if (!st || st.over || S.busy || S.replay || !S.history.length) return;
  if (S.mode === 'ai' && st.turn !== S.color) return;
  const r = cv.getBoundingClientRect(), k = cellAt(e.clientX - r.left, e.clientY - r.top);
  if (!k) return;
  const target = S.targets.find(m => m.to === k);
  if (target) { S.hint = null; play({ from: S.sel, to: k }); return; }
  if (st.cells[k] === st.turn) {
    S.sel = k; sfx.select();
    S.targets = [];
    for (const k2 in st.cells) if (st.cells[k2] === 0) { const d = Hexxa.dist(Hexxa.unkey(k), Hexxa.unkey(k2)); if (d === 1 || d === 2) S.targets.push({ to: k2, jump: d === 2 }); }
  } else { if (S.sel) sfx.bad(); S.sel = null; S.targets = []; }
});
cv.addEventListener('mousemove', e => { const r = cv.getBoundingClientRect(), k = cellAt(e.clientX - r.left, e.clientY - r.top); cv.style.cursor = k && S.state && (S.state.cells[k] === S.state.turn || S.targets.some(m => m.to === k)) ? 'pointer' : 'default'; });

// ---------- Replays & ranks ----------
async function loadRanks() {
  try {
    const [{ players }, stats] = await Promise.all([api('/api/leaderboard'), api('/api/stats')]);
    $('#ranks').innerHTML = '<tr><th>#</th><th>Player</th><th>Elo</th><th>W/L/D</th></tr>' + (players.length ? players.map((p, i) => `<tr><td>${i + 1}</td><td>${esc(p.name)}</td><td>${p.rating}</td><td>${p.wins}/${p.losses}/${p.draws}</td></tr>`).join('') : '<tr><td colspan="4" class="muted">No ranked games yet.</td></tr>');
    $('#stats').textContent = `${stats.finished} finished games · ${stats.moves} moves · human win rate vs hard: ${stats.byLevel.hard.humanWinRate ?? '—'}`;
  } catch (_) {}
}
async function loadReplays() {
  try {
    const { replays } = await api('/api/replays');
    $('#replays').innerHTML = replays.length ? replays.map(r => `<div class="item" data-id="${r.id}"><span>${esc(r.player)} vs AI·${r.level}<br><small class="muted">${esc(Hexxa.MAPS[r.map].name)} · ${r.moves} moves</small></span><b class="${r.result}">${r.result.toUpperCase()} ${r.score}</b></div>`).join('') : '<p class="muted">Finished ranked games appear here.</p>';
  } catch (_) {}
}
async function openReplay(id) {
  const g = await api('/api/games/' + id);
  S.replay = { states: Hexxa.replay(g.map, g.moves), i: 0, timer: null };
  S.names = { [g.human]: g.player, [3 - g.human]: `AI · ${g.level}` };
  $('#banner').classList.add('hidden'); $('#replay-bar').classList.remove('hidden');
  $('#rp-slider').max = S.replay.states.length - 1;
  resize(); seek(0);
}
function seek(i, animate = false) { const rp = S.replay; rp.i = i; $('#rp-slider').value = i; $('#rp-slider').setAttribute('aria-valuetext', `Move ${i} of ${rp.states.length - 1}`); $('#rp-label').textContent = `${i}/${rp.states.length - 1}`; S.state = rp.states[i]; if (animate && S.state.last) animateMove(S.state.last); renderHud(); }
function exitReplay() { if (!S.replay) return; clearInterval(S.replay.timer); S.replay = null; $('#replay-bar').classList.add('hidden'); if (S.history.length) S.state = S.history[S.history.length - 1]; resize(); renderHud(); }

// ---------- Controls ----------
const seg = (sel, cb) => $(sel).addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; $(sel).querySelectorAll('button').forEach(x => { const active = x === b; x.classList.toggle('on', active); x.setAttribute('aria-pressed', String(active)); }); cb(b.dataset.v); });
seg('#mode', v => { S.mode = v; $('#ai-opts').classList.toggle('hidden', v !== 'ai'); });
seg('#level', v => { S.level = v; });
seg('#color', v => { S.color = +v; });
$('#tabs').addEventListener('click', e => { const t = e.target.dataset.t; if (!t) return; document.querySelectorAll('#tabs button').forEach(b => { const active = b.dataset.t === t; b.classList.toggle('on', active); b.setAttribute('aria-selected', String(active)); }); document.querySelectorAll('.tab').forEach(x => x.classList.toggle('on', x.id === 't-' + t)); if (t === 'ranks') loadRanks(); if (t === 'replays') loadReplays(); });
$('#tabs').addEventListener('keydown', e => { const tabs = [...$('#tabs').querySelectorAll('[role="tab"]')], i = tabs.indexOf(e.target); if (i < 0) return; const next = e.key === 'ArrowRight' ? (i + 1) % tabs.length : e.key === 'ArrowLeft' ? (i - 1 + tabs.length) % tabs.length : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : -1; if (next < 0) return; e.preventDefault(); tabs[next].focus(); tabs[next].click(); });
$('#start').onclick = start; $('#again').onclick = start;
$('#map').onchange = () => { if (!S.game && S.mode === 'local' && S.history.length <= 1) start(); };
$('#hint').onclick = async () => { try { S.hint = await api(`/api/games/${S.game.id}/hint`); toast(`Try ${S.hint.jump ? 'jumping' : 'cloning'} ${S.hint.from} → ${S.hint.to}`); } catch (e) { toast('⚠ ' + e.message); } };
$('#undo').onclick = () => { if (S.history.length > 1) { S.history.pop(); setState(S.history[S.history.length - 1], { animate: false }); $('#banner').classList.add('hidden'); } };
$('#resign').onclick = async () => { if (!confirm('Resign this game?')) return; try { const g = await api(`/api/games/${S.game.id}/resign`, {}); S.game = g; S.state = { ...S.state, over: true, winner: 3 - g.human }; renderHud(); showBanner('🏳 Resigned', `rating ${g.ratingChange >= 0 ? '+' : ''}${g.ratingChange}`); sfx.lose(); loadRanks(); } catch (e) { toast('⚠ ' + e.message); } };
$('#replays').addEventListener('click', e => { const it = e.target.closest('.item'); if (it) openReplay(it.dataset.id).catch(err => toast('⚠ ' + err.message)); });
$('#rp-slider').oninput = e => seek(+e.target.value);
$('#rp-play').onclick = () => { const rp = S.replay; if (rp.timer) { clearInterval(rp.timer); rp.timer = null; $('#rp-play').textContent = '▶'; return; } if (rp.i >= rp.states.length - 1) seek(0); $('#rp-play').textContent = '⏸'; rp.timer = setInterval(() => { if (rp.i >= rp.states.length - 1) { clearInterval(rp.timer); rp.timer = null; $('#rp-play').textContent = '▶'; return; } seek(rp.i + 1, true); }, 650); };
$('#rp-exit').onclick = exitReplay;
$('#sound').onclick = () => { S.sound = !S.sound; $('#sound').textContent = S.sound ? '🔊' : '🔇'; $('#sound').setAttribute('aria-pressed', String(S.sound)); };
window.addEventListener('resize', resize);

// ---------- Boot ----------
(async function init() {
  $('#name').value = localStorage.getItem('hexxa-name') || '';
  try { const { maps } = await api('/api/maps'); $('#map').innerHTML = maps.map(m => `<option value="${m.id}">${esc(m.name)} · ${m.cells} cells</option>`).join(''); }
  catch (_) { $('#map').innerHTML = Object.entries(Hexxa.MAPS).map(([id, m]) => `<option value="${id}">${m.name}</option>`).join(''); }
  // Show an idle preview board until a match starts.
  S.history = [Hexxa.createState('classic')]; S.names = { 1: 'Orange', 2: 'Blue' }; S.mode = 'ai';
  resize(); setState(S.history[0], { animate: false }); S.history = [];
  $('#status').textContent = 'Set up a match to begin.';
  loadRanks();
  requestAnimationFrame(draw);
})();
