import * as THREE from 'three';
import { Menace, OPPONENTS, playFast, playTraced, winner, winningLine, isFull, TRANSFORMS, STAGE_TURNS, boxState, FULL_AT, reachableBoxes } from './engine.js';
import { World, BOX, BOARD, VISIBLE_CAP, drawEndLabel, loadTextures } from './scene.js';
import { anim, ease } from './anim.js';
import { PATTERNS, tileURL, SQUARE_NAMES } from './patterns.js';
import { swatchURL, swatchesReady } from './swatches.js';
import { boardSVG } from './draw2d.js';
import { MARBLE_R } from './physics.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const STORE = 'menace-save-v1';
const PREFS = 'menace-prefs-v1';

// ------------------------------------------------------------------ state
const menace = new Menace();
// A save that can't be read is set aside under another key rather than overwritten by the next game.
try { const s = localStorage.getItem(STORE); if (s) try { menace.load(s); } catch (e) { console.warn('MENACE: unreadable save kept as ' + STORE + '-unreadable', e); localStorage.setItem(STORE + '-unreadable', s); } } catch { /* storage unavailable: fresh machine */ }
const prefs = { speed: 1.5, follow: true, odds: true };
try { Object.assign(prefs, JSON.parse(localStorage.getItem(PREFS) || '{}')); } catch { /* defaults */ }
const save = () => { try { localStorage.setItem(STORE, menace.serialize()); localStorage.setItem(PREFS, JSON.stringify(prefs)); } catch { /* storage unavailable */ } };

const state = {
  tab: 'play', phase: 'idle', board: new Array(9).fill(0), records: [], gameId: 0,
  trainOpp: 'random', watching: false, training: false,
  inspecting: null, inspectBusy: false, selectedBox: null,
  boxFilter: 'all', boxSort: 'id', lastDecision: null, lastResult: null,
  odds: null, pick: -1, // MENACE's chances per real square while it decides, and the square it drew
};
let world;
let humanResolve = null;
const totalOf = (box) => box.beads.reduce((a, b) => a + b, 0);
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const pname = (p) => PATTERNS[p].name;
const unreachableSet = () => { const r = reachableBoxes(menace); return new Set(menace.boxes.filter((b) => !r.has(b.id)).map((b) => b.id)); };
// Reachability depends only on which moves still have beads, not how many. Each box's "live moves"
// mask is cached, and the search only reruns when one changes (a move loses its last bead, or an
// empty box is refilled) or the empty-box rule changes.
let liveMasks = null;
const liveMask = (b) => b.moves.reduce((k, m) => (b.beads[m] > 0 ? k | (1 << m) : k), 0);
function supportChanged() {
  let changed = !liveMasks;
  if (!liveMasks) liveMasks = new Array(menace.boxes.length);
  for (const b of menace.boxes) { const k = liveMask(b); if (liveMasks[b.id] !== k) { liveMasks[b.id] = k; changed = true; } }
  return changed;
}
// recompute which boxes MENACE can still reach and redraw the labels that changed
function refreshReach(force = false) {
  if (!supportChanged() && !force) return;
  const next = unreachableSet(), prev = world.unreachable;
  world.unreachable = next;
  let n = 0;
  for (const b of menace.boxes) if (next.has(b.id) !== prev.has(b.id) && !world.hidden.has(b.id)) { world.drawLabel(b.id, totalOf(b), false); n++; }
  if (n) world.flushLabels();
}
const swatchImg = (p, size = 22) => `<img src="${swatchURL(p, 64)}" width="${size}" height="${size}" alt="${pname(p)} bead">`;

// ------------------------------------------------------------------ boot
// Start downloading the textures right away. The scene is built and its shaders compiled while they
// arrive; nothing is drawn until both are done.
const texturesReady = loadTextures();
texturesReady.catch(() => {}); // reported by boot()
window.addEventListener('DOMContentLoaded', () => setTimeout(boot, 30));
const loadFailed = (e) => {
  console.error(e);
  $('#loading p').textContent = 'Could not load MENACE\'s images. Check your connection and reload.';
};

async function boot() {
  try { await swatchesReady; } catch (e) { loadFailed(e); return; } // tiny; the box labels need them
  world = new World($('#scene'), menace.boxes);
  supportChanged();
  world.unreachable = unreachableSet();
  for (const b of menace.boxes) world.drawLabel(b.id, totalOf(b), false);
  world.flushLabels();
  anim.speed = prefs.speed;
  world.followCamera = prefs.follow;
  buildExtras();
  buildUI();
  world.resize(); // the panel now has its contents, so the free area can be measured
  setupPointer();
  if (import.meta.env.DEV) window.__menace = { world, anim, state, menace, run: async (sec, fps = 30) => { for (let i = 0; i < sec * fps; i++) { world.tick(1 / fps); for (let k = 0; k < 20; k++) await null; } } };
  world.onFrame.push(updateFloaters, updateRing, updateOdds);
  world.camera.position.set(0, 95, 150);
  try {
    await Promise.all([texturesReady, world.renderer.compileAsync(world.scene, world.camera)]);
  } catch (e) { loadFailed(e); return; }
  world.ready = true;
  requestAnimationFrame(() => $('#loading').classList.add('done')); // once the first frame is drawn
  // Intro: a short camera move on the real clock (so a slow machine doesn't play it in slow motion).
  // Any click, scroll or key skips it.
  const skip = () => anim.skipRealTime();
  const inputs = ['pointerdown', 'wheel', 'keydown'];
  inputs.forEach((ev) => window.addEventListener(ev, skip, { passive: true }));
  world.go('overview', null, 1.2, true, { realTime: true }).then(() => {
    inputs.forEach((ev) => window.removeEventListener(ev, skip));
    // don't talk over something the user already started during the intro
    if (state.phase !== 'idle' || state.training || state.inspecting || state.resetting) return;
    caption('Welcome', 'This is MENACE: 304 matchboxes that learn tic-tac-toe. Press <b>New game</b>; MENACE (X) moves first.');
  });
}

// dishes in front of each lineup slot + the roulette ring
let ring;
function buildExtras() {
  const mat = new THREE.MeshStandardMaterial({ color: '#d9cbb0', roughness: 0.3, metalness: 0.1 });
  for (let k = 0; k < 4; k++) {
    const p = world.dishPos(k);
    const pts = [new THREE.Vector2(0, 0), new THREE.Vector2(0.75, 0.02), new THREE.Vector2(0.95, 0.22), new THREE.Vector2(1.0, 0.3)];
    const d = new THREE.Mesh(new THREE.LatheGeometry(pts, 32), mat);
    d.material.side = THREE.DoubleSide;
    d.position.set(p.x, 0, p.z); d.receiveShadow = d.castShadow = true;
    world.scene.add(d);
  }
  ring = new THREE.Mesh(new THREE.TorusGeometry(MARBLE_R * 1.45, 0.05, 10, 40), new THREE.MeshBasicMaterial({ color: '#ffd36b', toneMapped: false }));
  ring.rotation.x = Math.PI / 2; ring.visible = false; ring.target = null;
  world.scene.add(ring);
  oddsEls = state.board.map(() => { const el = document.createElement('div'); el.className = 'odds-tag'; el.hidden = true; $('#odds').appendChild(el); return el; });
}
function updateRing() {
  if (!ring.target) { ring.visible = false; return; }
  ring.visible = true;
  world.marbles.worldPos(ring.target, ring.position);
  ring.position.y += 0.02;
}

// ------------------------------------------------------------------ captions & floaters
function caption(step, html) {
  $('.cap-step').textContent = step || '';
  $('.cap-text').innerHTML = html || '';
  $('#caption').classList.toggle('hidden', !html);
}
const floaters = [];
function floater(pos, html, cls = 'neutral', dur = 1.8) {
  const el = document.createElement('div');
  el.className = 'floater ' + cls; el.innerHTML = html;
  $('#floaters').appendChild(el);
  const f = { el, pos: pos.clone(), t: 0, dur };
  floaters.push(f);
  return f;
}
function updateFloaters(dt) {
  for (let i = floaters.length - 1; i >= 0; i--) {
    const f = floaters[i];
    f.t += dt * anim.speed;
    const k = f.t / f.dur;
    const p = world.project(f.pos.clone().add(new THREE.Vector3(0, k * 2.5, 0)));
    f.el.style.left = p.x + 'px'; f.el.style.top = p.y + 'px';
    f.el.style.opacity = k < 0.15 ? k / 0.15 : k > 0.75 ? Math.max(0, (1 - k) / 0.25) : 1;
    if (k >= 1 || p.behind) { f.el.remove(); floaters.splice(i, 1); }
  }
}

// ------------------------------------------------------------------ the panel board (keyboard play)
// A 3x3 grid of buttons that mirrors the table. On your turn:
//  - the number keys play a square, laid out like a keypad: 7 8 9 on top, 1 2 3 at the bottom;
//  - the arrow keys move a highlight over the board (on the table too) and Space or Enter plays it;
//  - clicking a square here or on the table plays it.
// The keys work wherever focus is, except in form fields and the settings dialog. While MENACE
// decides, each square shows its chance of playing there.
const pct = (p) => (p > 0 && p < 0.01 ? '<1%' : Math.round(p * 100) + '%');
const PIECE_SVG = {
  1: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4.5 4.5l11 11M15.5 4.5l-11 11" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg>',
  2: '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="6" fill="none" stroke="currentColor" stroke-width="2.6"/></svg>',
};
// keypad digit <-> square (squares count from the top-left, row by row)
const KEY_OF = [7, 8, 9, 4, 5, 6, 1, 2, 3];
const SQ_OF_KEY = (k) => KEY_OF.indexOf(k);
let keyboardUser = false;
let cursor = 4, cursorOn = false; // the arrow-key highlight
let mouseSq = -1; // the square under the mouse, on the table or the panel board
const myTurn = () => state.phase === 'human' && !!humanResolve;
const canPlay = (sq) => myTurn() && state.board[sq] === 0;
function playSquare(sq) {
  if (canPlay(sq)) { cursorOn = false; humanResolve(sq); return true; }
  if (myTurn()) setStatus(`Square ${KEY_OF[sq]} is taken. Pick an empty one.`);
  return false;
}
// the table shows the square under the mouse, else the arrow-key highlight
function showHover() {
  if (mouseSq >= 0 && canPlay(mouseSq)) world.setHover(mouseSq);
  else if (cursorOn && myTurn()) world.setHover(cursor, true);
  else world.setHover(-1);
}
function moveCursor(key) {
  const r = Math.floor(cursor / 3), c = cursor % 3;
  if (cursorOn) cursor = { ArrowLeft: r * 3 + ((c + 2) % 3), ArrowRight: r * 3 + ((c + 1) % 3), ArrowUp: ((r + 2) % 3) * 3 + c, ArrowDown: ((r + 1) % 3) * 3 + c }[key];
  cursorOn = true; // the first press just shows where the highlight is
  renderPad(); showHover();
  const pad = $('#pad');
  if (pad.contains(document.activeElement)) pad.children[cursor].focus({ preventScroll: true });
}
function buildPad() {
  const pad = $('#pad');
  pad.innerHTML = state.board.map((_, sq) => `<button type="button" class="sq" data-sq="${sq}"><kbd aria-hidden="true">${KEY_OF[sq]}</kbd><span class="mark"></span></button>`).join('');
  pad.addEventListener('click', (e) => { const b = e.target.closest('[data-sq]'); if (b) playSquare(+b.dataset.sq); });
  pad.addEventListener('focusin', (e) => { const b = e.target.closest('[data-sq]'); if (!b) return; cursor = +b.dataset.sq; cursorOn = true; renderPad(); showHover(); });
  pad.addEventListener('pointerover', (e) => { const b = e.target.closest('[data-sq]'); mouseSq = b ? +b.dataset.sq : -1; showHover(); });
  pad.addEventListener('pointerleave', () => { mouseSq = -1; showHover(); });
  window.addEventListener('pointerdown', () => (keyboardUser = false), true);
  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    keyboardUser = true;
    if (e.defaultPrevented || e.target.closest?.('input, select, textarea') || $('#settings').open) return;
    if (e.key === 'Escape' && state.inspecting) { putBackByUser(); return; }
    if (!myTurn()) return;
    const inPad = !!e.target.closest?.('#pad');
    if (/^[1-9]$/.test(e.key)) { e.preventDefault(); playSquare(SQ_OF_KEY(+e.key)); }
    else if (e.key.startsWith('Arrow')) { e.preventDefault(); moveCursor(e.key); }
    // Space or Enter plays the highlight; on a panel square the button's own click does that
    // (Enter is left alone on other buttons and links, so it still presses them)
    else if (cursorOn && !inPad && (e.key === ' ' || (e.key === 'Enter' && !e.target.closest?.('button, a, summary')))) { e.preventDefault(); playSquare(cursor); }
  });
}
function renderPad() {
  const pad = $('#pad');
  if (!pad?.childElementCount) return;
  const mine = myTurn();
  const odds = prefs.odds ? state.odds : null;
  pad.classList.toggle('live', mine);
  [...pad.children].forEach((b, sq) => {
    const v = state.board[sq], p = odds?.[sq], playable = mine && v === 0;
    b.className = `sq${v === 1 ? ' x' : v === 2 ? ' o' : ''}${playable ? ' can' : ''}${p != null ? ' odds' : ''}${state.pick === sq ? ' pick' : ''}${mine && cursorOn && cursor === sq ? ' cursor' : ''}`;
    b.setAttribute('aria-disabled', String(!playable));
    b.style.setProperty('--p', p ?? 0);
    b.querySelector('.mark').innerHTML = v ? PIECE_SVG[v] : p != null ? pct(p) : '';
    const what = v === 1 ? 'X' : v === 2 ? 'O' : p != null ? `empty, MENACE's chance ${pct(p)}` : 'empty';
    b.setAttribute('aria-label', `${KEY_OF[sq]}, ${SQUARE_NAMES[sq]}: ${what}`);
    b.tabIndex = sq === cursor ? 0 : -1;
  });
}
// your turn: the highlight moves to an empty square, and shows straight away for keyboard users
function startTurn() {
  if (state.board[cursor] !== 0) cursor = state.board[4] === 0 ? 4 : Math.max(0, state.board.indexOf(0));
  cursorOn = keyboardUser;
  renderPad(); showHover();
}

// MENACE's chance of playing each real square, from the beads in the box it opened. The squares
// it can't play (taken, or the mirror image of a move it already has a bead for) get none.
let oddsEls = [];
function showOdds(d) {
  state.pick = -1;
  if (!d) state.odds = null;
  else {
    const tot = d.before.reduce((a, b) => a + b, 0);
    state.odds = new Array(9).fill(null);
    for (const m of d.box.moves) state.odds[TRANSFORMS[d.t].inv[m]] = tot ? d.before[m] / tot : 0;
  }
  renderPad();
}
// labels on the table, just below each square's bead picture
function updateOdds() {
  const odds = prefs.odds ? state.odds : null;
  oddsEls.forEach((el, sq) => {
    const p = odds?.[sq];
    if (p == null) { el.hidden = true; return; }
    const pos = world.squarePos(sq); pos.z += 2.25;
    const s = world.project(pos);
    el.hidden = s.behind;
    el.style.left = s.x + 'px'; el.style.top = s.y + 'px';
    const t = pct(p);
    if (el.textContent !== t) el.textContent = t;
    el.classList.toggle('pick', state.pick === sq);
    el.classList.toggle('zero', p === 0);
  });
}

// ------------------------------------------------------------------ physical helpers
const V = (x, y, z) => new THREE.Vector3(x, y, z);
function flyMarble(e, to, { peak = 4, dur = 0.8, spin = 9 } = {}) {
  const from = e.pos.clone();
  const axis = V(Math.random() - 0.5, Math.random() * 0.3, Math.random() - 0.5).normalize();
  const q0 = e.q.clone(), dq = new THREE.Quaternion();
  return anim.tween(dur, (t) => {
    e.pos.lerpVectors(from, to, t);
    e.pos.y += Math.sin(t * Math.PI) * peak;
    dq.setFromAxisAngle(axis, t * spin); e.q.copy(q0).premultiply(dq);
  }, ease.inOut);
}
function dropInto(container, e, worldPt, speed = 0.02) {
  const local = container.obj.worldToLocal(worldPt.clone());
  const cq = container.obj.getWorldQuaternion(new THREE.Quaternion()).invert();
  e.q = cq.multiply(e.q);
  container.add(e, local);
  e.py = e.y + speed;
  container.wake();
}
function arcGroup(g, to, dur = 1.1, lift = 5) {
  const from = g.position.clone();
  const roll = (Math.random() - 0.5) * 0.25;
  return anim.tween(dur, (t) => {
    g.position.lerpVectors(from, to, t);
    g.position.y += Math.sin(t * Math.PI) * lift;
    g.rotation.z = Math.sin(t * Math.PI) * roll;
    g.rotation.x = -Math.sin(t * Math.PI) * 0.12;
  }, ease.inOut).then(() => g.rotation.set(0, 0, 0));
}
async function boxFromSlot(model, id, dest) {
  const slot = world.slotPos(id);
  model.group.position.copy(slot);
  world.hideSlot(id, true);
  const out = slot.clone(); out.z += BOX.L + 0.8;
  await anim.tween(0.55, (e) => model.group.position.lerpVectors(slot, out, e), ease.inOut);
  await arcGroup(model.group, dest, 1.1, 5);
}
async function boxToSlot(model, id) {
  const slot = world.slotPos(id);
  const out = slot.clone(); out.z += BOX.L + 0.8;
  await arcGroup(model.group, out, 1.0, 5);
  await anim.tween(0.45, (e) => model.group.position.lerpVectors(out, slot, e), ease.inOut);
  world.hideSlot(id, false);
  world.drawLabel(id, totalOf(menace.boxes[id]));
  world.releaseModel(model);
}
async function shake(model) {
  const g = model.group, x0 = g.position.x, z0 = g.position.z;
  await anim.tween(0.9, (e, k) => {
    const a = Math.sin(k * Math.PI) * 0.4;
    g.position.x = x0 + Math.sin(k * Math.PI * 2 * 4) * a;
    g.position.z = z0 + Math.sin(k * Math.PI * 2 * 3 + 1) * a * 0.5;
    g.rotation.z = Math.sin(k * Math.PI * 2 * 4 + 0.5) * a * 0.08;
  }, ease.linear);
  g.position.x = x0; g.position.z = z0; g.rotation.z = 0;
}
// a spotlight ring hops between random marbles before settling on the chosen one
async function roulette(model, chosen) {
  const items = model.container.items;
  const hops = Math.min(9, Math.max(3, items.length));
  for (let i = 0; i < hops; i++) {
    ring.target = items[Math.floor(Math.random() * items.length)];
    await anim.wait(0.06 + (i / hops) * 0.12);
  }
  ring.target = chosen;
  await anim.wait(0.35);
}
function trayDrop(model, jitter = 0) {
  return model.tray.localToWorld(V((Math.random() - 0.5) * jitter, BOX.H + 1.8, (Math.random() - 0.5) * jitter));
}
function beadMap(box, t) {
  const map = new Array(9).fill(null);
  for (const j of box.moves) map[TRANSFORMS[t].inv[j]] = j;
  return map;
}

// ------------------------------------------------------------------ MENACE's move
async function menaceMove(k) {
  await waitInspect();
  await putBackInspect();
  const d = menace.decide(state.board);
  const rec = { d, k };
  if (d.forced) {
    caption('Move 9', 'Only one square is left, so MENACE needs no box. It just plays there.');
    setStatus('MENACE plays the last square', true);
    await world.go('play', null, 0.8);
    state.board[d.square] = 1;
    renderPad();
    rec.board = state.board.slice();
    await world.placePiece(d.square, 1);
    return rec;
  }
  const box = d.box;
  state.lastDecision = { rec, chosen: false };
  setStatus(`MENACE is looking for box #${box.id + 1}…`, true);
  caption('1 · Find', `MENACE finds the matchbox whose drawing matches the board: <b>box #${box.id + 1}</b>.`);
  renderDecision();
  const model = world.getModel();
  model.setBox(box, totalOf(box) + (d.resign ? 0 : 0));
  rec.model = model;
  world.fillTray(model, d.resign ? box.beads : d.before);
  model.group.position.copy(world.slotPos(box.id));
  model.group.visible = false;
  await Promise.all([world.go('slot', box.id, 1.0), world.flashSlot(box.id)]);
  model.group.visible = true;
  const dest = world.lineupPos(k);
  const camToBox = anim.wait(0.5).then(() => world.go('box', k, 1.2));
  await boxFromSlot(model, box.id, dest);
  await camToBox;
  caption('2 · Open', d.refilled ? `Box #${box.id + 1} had run out of beads, so it has been refilled with fresh ones.` : `Each bead's pattern names one square of the drawing on the box lid.${!d.resign && totalOf(box) > VISIBLE_CAP ? ` (${totalOf(box)} beads: the tray shows a ${VISIBLE_CAP}-bead sample in the same proportions.)` : ''}`);
  if (!d.resign) showOdds(d);
  await Promise.all([model.open(0.6), d.resign ? null : world.showDecals(beadMap(box, d.t))]);
  if (d.resign) {
    caption('Empty!', `Box #${box.id + 1} is empty: every move from here has lost before. Following Michie's rule, MENACE <b>resigns</b>.`);
    floater(trayDrop(model), 'Empty: resigns', 'down', 2.2);
    await anim.wait(1.6);
    return rec;
  }
  caption('3 · Shake', `Shake the box and draw one bead blind. A move with more beads is more likely to be picked.`);
  await shake(model);
  const candidates = model.container.items.filter((m) => m.pattern === d.bead);
  const chosen = candidates[Math.floor(Math.random() * candidates.length)];
  await roulette(model, chosen);
  ring.target = null;
  world.marbles.detach(chosen);
  rec.marble = chosen;
  const up = chosen.pos.clone(); up.y += 3.2;
  await flyMarble(chosen, up, { peak: 0, dur: 0.45, spin: 4 });
  state.lastDecision.chosen = true;
  state.pick = d.square;
  renderDecision(); renderPad();
  const T = TRANSFORMS[d.t];
  const turned = d.t === 0 ? '' : ` The board is ${T.label} the drawing, so that square is the <b>${SQUARE_NAMES[d.square]}</b> one here.`;
  caption('4 · Play', `${swatchImg(d.bead, 18)} <b>${pname(d.bead)}</b> bead = the <b>${SQUARE_NAMES[d.bead]}</b> square of the drawing.${turned}`);
  setStatus(`MENACE drew a ${pname(d.bead)} bead`, true);
  const camBoard = world.go('boxAndBoard', k, 1.0);
  const sq = world.squarePos(d.square); sq.y += MARBLE_R + 0.15;
  await flyMarble(chosen, sq, { peak: 5, dur: 0.95 });
  world.pulseDecal(d.square);
  await anim.wait(0.25);
  const dish = world.dishPos(k);
  const toDish = flyMarble(chosen, dish, { peak: 4, dur: 0.85 });
  await anim.wait(0.12);
  state.board[d.square] = 1;
  showOdds(null);
  await world.placePiece(d.square, 1);
  await Promise.all([toDish, camBoard]);
  caption('5 · Wait', `The drawn bead waits in the dish beside its box until the game is over.`);
  await Promise.all([world.showDecals(null), model.close(0.5)]);
  return rec;
}

// ------------------------------------------------------------------ game loop
async function playGame(opp) {
  if (state.phase !== 'idle' || state.training || state.resetting) return;
  state.phase = 'menace'; updateButtons();
  await waitInspect();
  const gid = ++state.gameId;
  state.board = new Array(9).fill(0);
  state.records = [];
  state.lastResult = null;
  renderTimeline(); renderPad();
  await putBackInspect();
  await world.clearPieces();
  let result = null, slot = 0;
  for (let turn = 0; ; turn++) {
    if (turn % 2 === 0) {
      state.phase = 'menace'; updateButtons();
      const rec = await menaceMove(slot);
      if (rec.model) slot++;
      state.records.push(rec);
      renderTimeline();
      if (rec.d.resign) { result = 'L'; break; }
    } else {
      let sq;
      if (opp === 'human') {
        state.phase = 'human'; updateButtons();
        // listen for the click (or Abandon) straight away, even while the camera is still moving
        const pick = new Promise((r) => (humanResolve = r));
        promptHuman();
        startTurn();
        world.go('play', null, 1.0);
        sq = await pick;
        humanResolve = null;
        if (sq < 0 || gid !== state.gameId) { await abandon(); return; }
        state.phase = 'menace'; updateButtons();
        world.setHover(-1);
      } else {
        setStatus(`${OPPONENTS[opp].name} is thinking…`, true);
        caption('Opponent', `The ${OPPONENTS[opp].name.toLowerCase()} plays O.`);
        await world.go('play', null, 0.8);
        sq = OPPONENTS[opp].move(state.board);
      }
      state.board[sq] = 2;
      renderPad();
      await world.placePiece(sq, 2);
      renderTimeline();
    }
    const w = winner(state.board);
    if (w) { result = w === 1 ? 'W' : 'L'; break; }
    if (isFull(state.board)) { result = 'D'; break; }
  }
  await endGame(result);
}

function promptHuman() {
  setStatus('Your turn: you are O.');
  caption('Your move', 'You are <b>O</b>. Click an empty square, press its number (laid out like a keypad), or move with the arrow keys and press <b>Space</b>.');
}

async function abandon() {
  caption('Abandoned', 'Game abandoned, so nothing is learned. The boxes go back unchanged.');
  await Promise.all(state.records.filter((r) => r.model).map(async (r, i) => {
    await anim.wait(i * 0.2);
    if (r.marble) { const m = r.marble; await flyMarble(m, trayDrop(r.model), { peak: 3, dur: 0.6 }); world.marbles.destroy(m); }
    await r.model.close(0.3);
    await boxToSlot(r.model, r.d.box.id);
  }));
  state.records = [];
  renderTimeline();
  state.phase = 'idle'; updateButtons();
  setStatus('Game abandoned. Press New game to play again.');
}

async function endGame(result) {
  state.phase = 'learning'; updateButtons();
  state.lastResult = result;
  const line = winningLine(state.board);
  const words = { W: 'MENACE wins!', D: "It's a draw.", L: 'MENACE loses.' };
  setStatus(words[result]);
  await world.go('play', null, 0.8);
  if (line) await world.showWinLine(line);
  const r = menace.config.reward;
  const amount = result === 'W' ? r.win : result === 'D' ? r.draw : r.loss;
  const verb = amount > 0 ? `gets <b>${amount} more</b> bead${amount === 1 ? '' : 's'} with the pattern it drew` : amount < 0 ? `has its drawn bead <b>confiscated</b>` : `gets its bead back, unchanged`;
  caption('Learn', `${words[result]} Now MENACE learns: every box it used ${verb}.`);
  await anim.wait(1.0);
  const used = state.records.filter((rec) => rec.model);
  const changes = menace.learn(used.filter((rec) => rec.d.bead != null).map((rec) => rec.d), result);
  for (const c of changes) used.find((rec) => rec.d.box === c.box).change = c;
  refreshReach();
  renderTimeline(); renderScore(); renderDecision();
  if (used.length) await world.go('lineup', null, 1.0);
  await Promise.all(used.map((rec, i) => anim.wait(i * 0.45).then(() => reinforce(rec))));
  caption('Put away', 'The boxes go back into the cabinet, a little wiser than before.');
  const camCab = used.length ? world.go('cabinet', null, 1.4) : null;
  await Promise.all(used.map((rec, i) => anim.wait(i * 0.25).then(() => boxToSlot(rec.model, rec.d.box.id))));
  for (const rec of used) rec.model = null; // back in the cabinet, free to inspect
  await camCab;
  save();
  renderTrainChart();
  if (state.tab === 'boxes') { renderBoxes(); applyCabinetView(true); }
  state.phase = 'idle'; updateButtons();
  setStatus(`${words[result]} Press New game to play again.`);
  const still = amount > 0 && changes.length > 0 && changes.every((c) => c.delta === 0 && !c.evicted?.length);
  const lesson = still ? 'Every box it used was already full of the bead it drew, so nothing changed.' : amount === 0 ? 'No beads were added or taken away, so nothing changed.' : result === 'L' ? 'Losing moves just became rarer.' : result === 'W' ? 'Winning moves just became more likely.' : amount > 0 ? 'Drawing moves got a small boost.' : 'Drawing moves just became rarer.';
  caption(result === 'W' ? 'MENACE won' : result === 'D' ? 'Draw' : 'MENACE lost', `Game ${menace.history.length} done. ${lesson}`);
  if (!state.watching) await world.go('play', null, 1.2);
}

// A loss: the box stays shut. The bead MENACE drew is already out in the dish beside it, so it goes
// straight from the dish into the confiscated bowl. Only a harsher penalty than -1 (Settings) also
// takes beads of that move out of the box, which then has to open.
async function confiscate(rec) {
  const { model, marble, change } = rec, p = change.bead;
  const bin = () => world.discardBowl.localToWorld(V((Math.random() - 0.5) * 2, 4, (Math.random() - 0.5) * 2));
  floater(marble.pos.clone().add(V(0, 1.2, 0)), `${change.delta} ${swatchImg(p, 18)}`, 'down', 2.2);
  await anim.wait(0.35);
  const to = bin();
  await flyMarble(marble, to, { peak: 6, dur: 0.95 });
  dropInto(world.discard, marble, to);
  const more = -change.delta - 1;
  if (more > 0) {
    await model.open(0.5);
    for (let i = 0; i < more; i++) {
      const extra = model.container.items.find((m) => m.pattern === p);
      if (!extra) break;
      world.marbles.detach(extra);
      const b2 = bin();
      await flyMarble(extra, b2, { peak: 6, dur: 0.8 });
      dropInto(world.discard, extra, b2);
    }
  }
  trimDiscard();
  model.updateEnd(totalOf(change.box));
  await anim.wait(0.4);
  if (more > 0) await model.close(0.45);
}

// keep the confiscated bowl from overflowing
function trimDiscard() { while (world.discard.items.length > 60) world.marbles.destroy(world.discard.items[0]); }

async function reinforce(rec) {
  const { model, marble, change } = rec;
  if (!change || !marble) { await model.close(0.3); return; }
  const delta = change.delta, p = change.bead;
  if (delta < 0) { await confiscate(rec); return; }
  await model.open(0.5);
  const top = trayDrop(model);
  floater(top, `${delta > 0 ? '+' + delta : '±0'} ${swatchImg(p, 18)}`, delta > 0 ? 'up' : 'neutral', 2.2);
  await flyMarble(marble, top, { peak: 3, dur: 0.6 });
  dropInto(model.container, marble, top);
  // the box is full: make room by taking out beads of other moves first
  if (change.evicted?.length) {
    const n = change.evicted.reduce((a, e) => a + e.n, 0);
    floater(top.clone().add(V(0, 1.4, 0)), `Full: ${n} out`, 'down', 2.2);
    for (const ev of change.evicted) for (let i = 0; i < ev.n; i++) {
      const out = model.container.items.find((m) => m.pattern === ev.bead && m !== marble);
      if (!out) break;
      world.marbles.detach(out);
      const bin = world.discardBowl.localToWorld(V((Math.random() - 0.5) * 2, 4, (Math.random() - 0.5) * 2));
      await anim.wait(0.1);
      flyMarble(out, bin, { peak: 6, dur: 0.9 }).then(() => { dropInto(world.discard, out, bin); trimDiscard(); });
    }
    await anim.wait(0.5);
  }
  for (let i = 0; i < delta; i++) {
    const e = world.takeFromSupply(p);
    const to = trayDrop(model, 1.2);
    await anim.wait(0.12);
    flyMarble(e, to, { peak: 7, dur: 0.85 }).then(() => dropInto(model.container, e, to));
  }
  await anim.wait(0.9);
  model.updateEnd(totalOf(change.box));
  await model.close(0.45);
}

// ------------------------------------------------------------------ inspection
async function inspect(id) {
  if (state.inspectBusy || state.training || state.resetting || state.phase === 'menace' || state.phase === 'learning') return;
  if (state.records.some((r) => r.model && r.d.box?.id === id)) { caption('In use', `Box #${id + 1} is out on the table for the current game.`); return; }
  if (state.inspecting?.id === id) return;
  state.inspectBusy = true;
  await putBackInspect(true);
  state.selectedBox = id;
  if (state.tab !== 'boxes') setTab('boxes'); else renderBoxes();
  // looking at one box ends the group highlight, so the cabinet is normal again when it goes back
  world.setDimmed(null); world.clearLit();
  const box = menace.boxes[id];
  const model = world.getModel();
  model.setBox(box, totalOf(box));
  world.fillTray(model, box.beads);
  model.group.visible = false;
  state.inspecting = { id, model };
  caption('Inspect', `Pulling out box #${id + 1}…`);
  await Promise.all([world.go('slot', id, 0.9), world.flashSlot(id)]);
  model.group.visible = true;
  const cam = anim.wait(0.4).then(() => world.go('inspect', null, 1.2));
  await boxFromSlot(model, id, world.inspectSpot);
  await cam;
  await model.open(0.6);
  caption('Inspect', `Box #${id + 1}: ${totalOf(box)} beads${totalOf(box) > VISIBLE_CAP ? ` (the tray shows a ${VISIBLE_CAP}-bead sample in the same proportions)` : ''}. Drag to orbit, scroll to zoom, click the box to put it back.`);
  state.inspectBusy = false;
}
// the user put the inspected box back: the camera follows it into the cabinet, then play carries on
async function putBackByUser() {
  const ins = state.inspecting;
  if (!ins || state.inspectBusy) return;
  state.inspectBusy = true;
  caption('Inspect', `Box #${ins.id + 1} goes back into its slot.`);
  const cam = world.go('slot', ins.id, 1.3);
  await putBackInspect();
  await cam;
  state.inspectBusy = false;
  if (state.inspecting) return;
  if (state.phase === 'human') { setTab('play'); promptHuman(); await world.go('play', null, 1.0); return; }
  if (state.phase !== 'idle' || state.training) return;
  caption('Cabinet', `Box #${ins.id + 1} is back in the cabinet. Click any box to look inside.`);
  if (state.tab === 'boxes') applyCabinetView(true);
}
// wait for a box that is on its way out or back in before anything else moves the boxes
async function waitInspect() { while (state.inspectBusy) await anim.wait(0.05); }
async function putBackInspect(keepSel = false) {
  const ins = state.inspecting;
  if (!ins) return;
  state.inspecting = null;
  if (!keepSel) { state.selectedBox = null; if (state.tab === 'boxes') renderBoxes(); }
  await ins.model.close(0.35);
  await boxToSlot(ins.model, ins.id);
}

// ------------------------------------------------------------------ training
// Fast-forward: a fixed view of the cabinet and the board. Each game is replayed in about half a
// second: pieces pop onto the board while the boxes MENACE used light up in the cabinet, then the
// used boxes flash in the result's colour (same as the chart) as their beads are updated.
const RESULT_GLOW = { W: '#3987e5', D: '#d95926', L: '#199e70' };
const RESULT_WORD = { W: 'Win', D: 'Draw', L: 'Loss' };
const GAME_SECONDS = 0.5;
async function fastTrain(n) {
  if (state.phase !== 'idle' || state.training) return;
  const T = (state.training = { n, done: 0, skip: false, stop: false });
  updateButtons();
  await waitInspect();
  await putBackInspect();
  world.setDimmed(null); world.clearLit();
  const opp = OPPONENTS[state.trainOpp].move, oppName = OPPONENTS[state.trainOpp].name.toLowerCase();
  const bar = $('#train-progress i');
  const real = (sec) => sec * anim.speed; // anim durations are speed-scaled; these must stay in real seconds
  caption('Fast-forward', `Playing ${n.toLocaleString('en-GB')} games against the ${oppName}. Lit boxes are the ones MENACE is using.`);
  await Promise.all([world.go('train', null, 1.0, true), world.clearPieces(0.3)]);
  const tally = { W: 0, D: 0, L: 0 };
  const progress = () => {
    bar.style.width = (T.done / n) * 100 + '%';
    $('#train-count').textContent = `Game ${T.done.toLocaleString('en-GB')} of ${n.toLocaleString('en-GB')} · ${tally.W} won · ${tally.D} drawn · ${tally.L} lost`;
  };
  while (T.done < n && !T.stop) {
    if (T.skip) {
      for (; T.done < n; T.done++) tally[playFast(menace, opp)]++;
      world.clearLit();
      break;
    }
    const game = playTraced(menace, opp);
    tally[game.result]++;
    T.done++;
    save();
    await replayGame(game, real);
    progress(); renderScore();
    if (T.done % 5 === 0 || T.done === n) renderTrainChart();
  }
  progress();
  if (supportChanged()) world.unreachable = unreachableSet();
  for (const b of menace.boxes) world.drawLabel(b.id, totalOf(b), false);
  world.flushLabels();
  save();
  renderScore(); renderTrainChart();
  setTimeout(() => { bar.style.width = '0'; $('#train-count').textContent = ''; }, 1500);
  state.training = false; updateButtons();
  const last = menace.history.slice(-Math.min(T.done, 100));
  const c = (x) => last.filter((r) => r === x).length;
  caption('Trained', `${T.stop ? 'Stopped after ' + T.done + ' games. ' : 'Done. '}In the last ${plural(last.length, 'game')}: ${plural(c('W'), 'win')}, ${plural(c('D'), 'draw')}, ${plural(c('L'), 'loss', 'losses')}.`);
  if (state.tab === 'boxes') { renderBoxes(); applyCabinetView(true); }
}

async function replayGame(game, real) {
  await world.clearPieces(0);
  const plies = game.plies;
  const gap = Math.min(0.05, (GAME_SECONDS * 0.64) / plies.length);
  for (const ply of plies) {
    if (ply.d?.box) world.lightSlot(ply.d.box.id, '#ffc94d');
    if (ply.square >= 0) world.placePiece(ply.square, ply.player, real(0.14), 3.5);
    await anim.wait(real(gap));
  }
  const line = winningLine(game.board);
  if (line) world.showWinLine(line, real(0.08));
  // the learning step: every used box flashes in the result colour and its label updates
  world.clearLit();
  for (const ch of game.changes) {
    world.fadeSlot(ch.box.id, RESULT_GLOW[game.result], 0.7);
    world.drawLabel(ch.box.id, totalOf(ch.box), false);
  }
  world.flushLabels();
  refreshReach();
  const r = menace.config.reward, amt = r[{ W: 'win', D: 'draw', L: 'loss' }[game.result]];
  floater(V(BOARD.x, BOARD.top + 3, BOARD.z), `${RESULT_WORD[game.result]} ${amt > 0 ? '+' + amt : amt < 0 ? '−' + -amt : '±0'}`, amt > 0 ? 'up' : amt < 0 ? 'down' : 'neutral', real(0.55));
  await anim.wait(real(Math.max(0.12, GAME_SECONDS - gap * plies.length)));
}
// Change every box at once (a reset, or loading a save file). A light sweeps across the cabinet,
// column by column, redrawing each label as it passes.
async function sweepCabinet(change, step, during, after) {
  if (state.phase !== 'idle' || state.training || state.resetting) return false;
  state.resetting = true; updateButtons();
  await waitInspect();
  await putBackInspect();
  change();
  supportChanged();
  world.unreachable = unreachableSet();
  save(); renderScore(); renderTrainChart();
  state.lastDecision = null; renderDecision();
  world.setDimmed(null); world.clearLit();
  caption(step, during);
  await world.go('cabinet', null, 0.9, true);
  const cols = new Map();
  for (const b of menace.boxes) { const x = Math.round(world.slotPos(b.id).x * 10); if (!cols.has(x)) cols.set(x, []); cols.get(x).push(b.id); }
  for (const x of [...cols.keys()].sort((a, b) => a - b)) {
    for (const id of cols.get(x)) { world.drawLabel(id, totalOf(menace.boxes[id]), false); world.fadeSlot(id, '#ffc94d', 0.6); }
    world.flushLabels();
    await anim.wait(0.045);
  }
  state.resetting = false; updateButtons();
  renderBoxes(); applyCabinetView(state.tab === 'boxes');
  caption(step, after);
  return true;
}
// Put every box back to its starting beads. everything = also forget the game record.
function resetBoxes(everything) {
  return sweepCabinet(() => (everything ? menace.reset() : menace.resetBoxes()), 'Reset',
    everything ? 'MENACE has forgotten everything: every box is going back to its starting beads.' : 'Every box is going back to its starting beads. The game record is kept, so you can watch MENACE learn again.',
    everything ? 'MENACE has forgotten everything. Every box holds its starting beads again.' : 'Every box holds its starting beads again: 4, 3, 2 or 1 per move, depending on the move.');
}

// ------------------------------------------------------------------ save files
// MENACE saves itself in this browser after every game. Settings can also download it as a file
// and load one back: the file is checked first, and loading asks for a second click because it
// replaces the machine that is here.
let pendingImport = null;
function clearImport() {
  pendingImport = null;
  const ib = $('#btn-import');
  if (ib) { ib.textContent = 'Load from a file…'; ib.classList.remove('danger'); }
  const note = $('#io-note'); if (note) note.textContent = '';
}
function setupSaveFile() {
  const note = $('#io-note'), ib = $('#btn-import'), file = $('#file-import');
  $('#btn-export').addEventListener('click', () => {
    const url = URL.createObjectURL(new Blob([menace.serialize()], { type: 'application/json' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: `menace-${menace.history.length}-game${menace.history.length === 1 ? '' : 's'}.json` });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    clearImport();
    note.textContent = `Downloaded MENACE after ${plural(menace.history.length, 'game')}.`;
  });
  ib.addEventListener('click', async () => {
    if (!pendingImport) { file.value = ''; file.click(); return; }
    if (state.phase !== 'idle' || state.training || state.resetting) { note.textContent = 'Finish the current game first.'; return; }
    const { text, games } = pendingImport;
    $('#settings').close();
    await sweepCabinet(() => menace.load(text), 'Loaded',
      'Loading the saved MENACE: every box is getting the beads from the file.',
      `Loaded a MENACE that has played ${plural(games, 'game')}. Every box now holds the beads from the file.`);
    renderLearnRewards();
  });
  file.addEventListener('change', async () => {
    const f = file.files[0];
    if (!f) return;
    clearImport();
    try {
      if (f.size > 2e6) throw new Error('too large');
      const text = await f.text();
      const probe = new Menace();
      probe.load(text); // throws on anything that isn't a sound save
      pendingImport = { text, games: probe.history.length };
      ib.textContent = 'Click again to replace this MENACE'; ib.classList.add('danger');
      note.textContent = `${f.name} holds a MENACE that has played ${plural(probe.history.length, 'game')}. Loading it replaces this one (${plural(menace.history.length, 'game')}); download this one first to keep it.`;
    } catch {
      note.textContent = `${f.name} isn't a MENACE save file, so nothing was loaded.`;
    }
  });
}

async function watch(continuous) {
  if (state.watching) { state.watching = false; state.watchStopping = state.phase !== 'idle'; updateButtons(); return; }
  state.watching = continuous;
  if (!continuous) { await playGame(state.trainOpp); return; }
  updateButtons();
  while (state.watching) {
    await playGame(state.trainOpp);
    await anim.wait(0.6);
  }
  state.watchStopping = false;
  updateButtons();
}

// ------------------------------------------------------------------ pointer
function setupPointer() {
  const el = $('#scene');
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -BOARD.top);
  let down = null, hoverId = -1, pending = null;
  const hit = (ev) => {
    const r = el.getBoundingClientRect();
    ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, world.camera);
    const res = { sq: -1, box: -1, marble: null, inspected: false };
    // the box out on the inspection stand: clicking it (or a bead in it) puts it back
    const ins = state.inspecting;
    if (ins && !state.inspectBusy) {
      const ih = ray.intersectObject(ins.model.group, true);
      if (ih.length) res.inspected = true;
    }
    for (const m of world.marbles.meshes) m.computeBoundingSphere();
    const mh = ray.intersectObjects(world.marbles.meshes, false);
    if (mh.length) {
      const pi = world.marbles.meshes.indexOf(mh[0].object);
      res.marble = { pattern: pi, entity: world.marbles.byMesh[pi][mh[0].instanceId], dist: mh[0].distance };
    }
    const hits = ray.intersectObject(world.sleeves, false);
    if (res.marble && (!hits.length || res.marble.dist < hits[0].distance)) return res;
    if (hits.length) res.box = hits[0].instanceId;
    const p = new THREE.Vector3();
    if (ray.ray.intersectPlane(plane, p)) {
      const sq = world.squareAt(p);
      const boxDist = hits.length ? hits[0].distance : Infinity;
      if (sq >= 0 && p.distanceTo(ray.ray.origin) < boxDist) { res.sq = sq; res.box = -1; }
    }
    return res;
  };
  el.addEventListener('pointerdown', (ev) => (down = { x: ev.clientX, y: ev.clientY }));
  el.addEventListener('pointerup', (ev) => {
    if (!down || Math.hypot(ev.clientX - down.x, ev.clientY - down.y) > 6) return;
    down = null;
    const h = hit(ev);
    if (h.inspected || (h.marble && state.inspecting && h.marble.entity?.container === state.inspecting.model.container)) { putBackByUser(); return; }
    if (h.sq >= 0 && state.phase === 'human' && state.board[h.sq] === 0 && humanResolve) { humanResolve(h.sq); return; }
    if (h.box >= 0) inspect(h.box);
  });
  el.addEventListener('pointermove', (ev) => {
    if (pending) return;
    pending = requestAnimationFrame(() => {
      pending = null;
      const h = hit(ev);
      const canPlay = h.sq >= 0 && state.phase === 'human' && state.board[h.sq] === 0;
      mouseSq = canPlay ? h.sq : -1; showHover();
      const tip = $('#tooltip');
      if (h.marble) {
        const p = PATTERNS[h.marble.pattern];
        const inTray = state.inspecting && h.marble.entity?.container === state.inspecting.model.container;
        const where = h.marble.entity?.container === world.supply ? 'a spare bead' : h.marble.entity?.container === world.discard ? 'a confiscated bead' : `means the <b style="display:inline">${p.squareName}</b> square of a box's drawing${inTray ? '<br>Click to put the box back' : ''}`;
        tip.innerHTML = `${swatchImg(h.marble.pattern, 34)}<div><b>${p.name} bead</b><span>${p.desc}</span><br><span>${where}</span></div>`;
        tip.hidden = false;
        tip.style.left = Math.min(ev.clientX + 16, innerWidth - 260) + 'px'; tip.style.top = ev.clientY + 16 + 'px';
        if (hoverId >= 0) world.setHoverSlot(-1);
        hoverId = -1;
        el.classList.toggle('pointer', !!inTray);
        return;
      }
      if (h.inspected) {
        if (hoverId >= 0) world.setHoverSlot(-1);
        hoverId = -1;
        const b = menace.boxes[state.inspecting.id];
        tip.innerHTML = `${boardSVG(b.board, { size: 54 })}<div><b>Box #${b.id + 1}</b><span>Click to put it back</span></div>`;
        tip.hidden = false;
        tip.style.left = Math.min(ev.clientX + 16, innerWidth - 200) + 'px'; tip.style.top = ev.clientY + 16 + 'px';
        el.classList.add('pointer');
        return;
      }
      if (h.box >= 0 && !world.hidden.has(h.box)) {
        if (hoverId !== h.box) {
          hoverId = h.box; world.setHoverSlot(hoverId);
          const b = menace.boxes[h.box];
          const st = [STATE_NOTE[boxState(b)], world.unreachable.has(b.id) ? 'Unreachable now' : ''].filter(Boolean).join(' · ');
          tip.innerHTML = `${boardSVG(b.board, { size: 54 })}<div><b>Box #${b.id + 1}</b><span>Move ${b.turn} · ${totalOf(b)} beads</span>${st ? `<br><span>${st}</span>` : ''}<br><span>${state.training ? 'Training…' : 'Click to inspect'}</span></div>`;
        }
        tip.hidden = false;
        tip.style.left = Math.min(ev.clientX + 16, innerWidth - 200) + 'px'; tip.style.top = ev.clientY + 16 + 'px';
      } else {
        if (hoverId >= 0) world.setHoverSlot(-1);
        hoverId = -1; tip.hidden = true;
      }
      el.classList.toggle('pointer', canPlay || h.box >= 0);
    });
  });
  el.addEventListener('pointerleave', () => { $('#tooltip').hidden = true; mouseSq = -1; showHover(); });
}

// ------------------------------------------------------------------ UI
function setTab(tab) {
  state.tab = tab;
  $$('.tabs button').forEach((b) => b.setAttribute('aria-selected', b.dataset.tab === tab));
  $$('#panel section').forEach((s) => s.classList.toggle('active', s.dataset.panel === tab));
  if (tab === 'boxes') renderBoxes();
  if (tab === 'train') renderTrainChart();
  applyCabinetView(tab === 'boxes');
}

function buildUI() {
  $$('.tabs button').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
  $('#btn-view').addEventListener('click', () => world.go('overview', null, 1.4, true));

  // play
  $('[data-panel="play"]').innerHTML = `
    <h2>Play against MENACE</h2>
    <p class="lede">MENACE always moves first as <strong>X</strong>; you are <strong>O</strong>. Watch it pull a matchbox, draw a bead at random and play that square. When the game ends, it learns.</p>
    <div class="status" id="status"><span class="dot"></span><span id="status-text">Press New game to begin.</span></div>
    <div class="btn-row"><button class="btn primary" id="btn-new">New game</button><button class="btn" id="btn-quit">Abandon game</button></div>
    <div class="pad-row">
      <div class="pad" id="pad" role="group" aria-label="Board"></div>
      <p class="hint">On your turn, click a square, press its number (laid out like a keypad), or move with the arrow keys and press <kbd>Space</kbd>.<br>While MENACE decides, each square shows its chance of playing there.</p>
    </div>
    <h3>MENACE's record</h3>
    <div class="score" id="score"></div>
    <h3>MENACE's last decision</h3>
    <div id="decision"><div class="empty-note">Each time MENACE moves, its matchbox and beads appear here.</div></div>
    <h3>This game</h3>
    <ul class="timeline" id="timeline"></ul>`;
  $('#btn-new').addEventListener('click', async () => {
    if (state.phase === 'human' && humanResolve) { humanResolve(-1); await waitIdle(); }
    playGame('human');
  });
  $('#btn-quit').addEventListener('click', () => { if (state.phase === 'human' && humanResolve) humanResolve(-1); });
  buildPad();

  // train
  $('[data-panel="train"]').innerHTML = `
    <h2>Train MENACE</h2>
    <p class="lede">Michie trained MENACE by playing hundreds of games against it by hand. Here a robot opponent can do the playing for you.</p>
    <h3>Opponent</h3>
    <div class="opp" id="opp">${Object.entries(OPPONENTS).map(([k, o]) => `<label><input type="radio" name="opp" value="${k}" ${k === state.trainOpp ? 'checked' : ''}><span><strong>${o.name}</strong><small>${o.blurb}</small></span></label>`).join('')}</div>
    <h3>Watch it learn</h3>
    <div class="btn-row"><button class="btn" id="btn-watch1">Watch one game</button><button class="btn" id="btn-watch">Watch non-stop</button></div>
    <p class="hint">Tip: raise the animation speed in Settings.</p>
    <h3>Fast-forward</h3>
    <p class="hint">Each game replays in about half a second: the boxes MENACE uses light up in the cabinet, then flash in the result's colour as they learn.</p>
    <div class="btn-row"><button class="btn" data-train="10">+10 games</button><button class="btn" data-train="100">+100 games</button><button class="btn primary" data-train="1000">+1,000 games</button></div>
    <div class="btn-row" id="train-ctl" hidden><button class="btn" id="btn-skip">Finish instantly</button><button class="btn" id="btn-stop">Stop</button></div>
    <div class="progress" id="train-progress"><i></i></div>
    <p class="train-count" id="train-count" aria-live="polite"></p>
    <h3>Learning curve</h3>
    <div id="train-chart"></div>`;
  $$('#opp input').forEach((i) => i.addEventListener('change', () => (state.trainOpp = i.value)));
  $('#btn-watch1').addEventListener('click', () => watch(false));
  $('#btn-watch').addEventListener('click', () => watch(true));
  $$('[data-train]').forEach((b) => b.addEventListener('click', () => fastTrain(+b.dataset.train)));
  $('#btn-skip').addEventListener('click', () => { if (state.training) state.training.skip = true; });
  $('#btn-stop').addEventListener('click', () => { if (state.training) state.training.stop = true; });

  // boxes
  $('[data-panel="boxes"]').innerHTML = `
    <h2>The 304 matchboxes</h2>
    <p class="lede">One box for every position MENACE can face on its turn. Click a box here or in the cabinet to pull it out and look inside.</p>
    <div id="box-detail"></div>
    <h3>Light up in the cabinet</h3>
    <div class="filters" id="box-filters"></div>
    <p class="hint" id="filter-note"></p>
    <details class="box-key"><summary>How box states look in the cabinet</summary><div id="box-key"></div></details>
    <div class="btn-row"><button class="btn danger" id="btn-reset-boxes">Reset all boxes</button></div>
    <p class="hint">Puts every box back to its starting beads. MENACE's game record and learning curve are kept.</p>
    <h3>Sort</h3>
    <div class="filters" id="box-sorts">
      ${[['id', 'Number'], ['most', 'Most beads'], ['least', 'Fewest beads'], ['used', 'Most used']].map(([k, l]) => `<button class="chip" data-sort="${k}" aria-pressed="${k === 'id'}">${l}</button>`).join('')}
    </div>
    <div class="box-grid" id="box-grid"></div>`;
  $('#box-filters').addEventListener('click', (e) => { const b = e.target.closest('[data-filter]'); if (!b) return; state.boxFilter = b.dataset.filter; renderBoxes(); applyCabinetView(true, true); });
  // the example labels are only drawn when someone opens this section
  $('details.box-key').addEventListener('toggle', (e) => { if (e.target.open && !$('#box-key').childElementCount) renderBoxKey(); });
  let boxArmed = false;
  const rb = $('#btn-reset-boxes');
  rb.addEventListener('click', () => {
    if (state.phase !== 'idle' || state.training) { rb.textContent = 'Finish the current game first'; return; }
    if (!boxArmed) { boxArmed = true; rb.textContent = 'Click again: every box loses what it learned'; return; }
    boxArmed = false; rb.textContent = 'Reset all boxes';
    resetBoxes(false);
  });
  rb.addEventListener('blur', () => { boxArmed = false; rb.textContent = 'Reset all boxes'; });
  $('#box-sorts').addEventListener('click', (e) => { const b = e.target.closest('[data-sort]'); if (!b) return; state.boxSort = b.dataset.sort; $$('#box-sorts .chip').forEach((c) => c.setAttribute('aria-pressed', c === b)); renderBoxes(); });
  $('#box-grid').addEventListener('click', (e) => { const c = e.target.closest('[data-box]'); if (c) inspect(+c.dataset.box); });

  // learn
  $('[data-panel="learn"]').innerHTML = learnHTML();
  $('[data-panel="learn"]').addEventListener('click', (e) => { const b = e.target.closest('[data-show]'); if (b) showMe(b.dataset.show); });

  // legend
  $('#legend').innerHTML = `<details open><summary>Bead key</summary>
    <div class="grid">${PATTERNS.map((p, i) => `<div class="cell" title="${p.desc}">${swatchImg(i, 30)}<span>${p.name}</span></div>`).join('')}</div>
    <p>Laid out like the board: each bead names one square of a box's drawing.</p></details>`;

  // settings
  const dlg = $('#settings');
  $('#btn-settings').addEventListener('click', () => { syncSettings(); dlg.showModal(); });
  $('#set-speed').addEventListener('input', (e) => { prefs.speed = anim.speed = +e.target.value; $('#speed-out').textContent = prefs.speed + '×'; save(); });
  $('#set-follow').addEventListener('change', (e) => { prefs.follow = world.followCamera = e.target.checked; save(); });
  $('#set-odds').addEventListener('change', (e) => { prefs.odds = e.target.checked; save(); renderPad(); });
  $('#set-empty').addEventListener('change', (e) => { menace.config.emptyBox = e.target.value; save(); refreshReach(true); });
  for (const k of ['win', 'draw', 'loss']) $('#set-' + k).addEventListener('change', (e) => {
    const el = e.target, v = Math.min(+el.max, Math.max(+el.min, Math.round(+el.value) || 0));
    el.value = menace.config.reward[k] = v; save(); renderLearnRewards();
  });
  let armed = false;
  $('#btn-reset').addEventListener('click', (e) => {
    if (state.phase !== 'idle' || state.training) { e.target.textContent = 'Finish the current game first'; return; }
    if (!armed) { armed = true; e.target.textContent = 'Click again to confirm: all learning will be lost'; return; }
    armed = false; e.target.textContent = 'Reset MENACE (forget everything)';
    dlg.close();
    resetBoxes(true);
  });
  dlg.addEventListener('close', () => { armed = false; $('#btn-reset').textContent = 'Reset MENACE (forget everything)'; clearImport(); });
  setupSaveFile();
  renderScore(); renderTimeline(); updateButtons(); renderLearnRewards();
}
function syncSettings() {
  $('#set-speed').value = prefs.speed; $('#speed-out').textContent = prefs.speed + '×';
  $('#set-follow').checked = prefs.follow;
  $('#set-odds').checked = prefs.odds;
  $('#set-empty').value = menace.config.emptyBox;
  $('#set-win').value = menace.config.reward.win; $('#set-draw').value = menace.config.reward.draw; $('#set-loss').value = menace.config.reward.loss;
}
function waitIdle() { return new Promise((r) => { const t = () => (state.phase === 'idle' ? r() : setTimeout(t, 50)); t(); }); }

function updateButtons() {
  const idle = state.phase === 'idle' && !state.training && !state.resetting;
  const rb = $('#btn-reset-boxes'); if (rb) rb.disabled = !idle || state.watching;
  const nb = $('#btn-new');
  if (nb) nb.disabled = !(idle && !state.watching) && state.phase !== 'human';
  const q = $('#btn-quit'); if (q) q.disabled = state.phase !== 'human';
  $$('[data-train]').forEach((b) => (b.disabled = !idle || state.watching));
  const tc = $('#train-ctl'); if (tc) tc.hidden = !state.training;
  const w1 = $('#btn-watch1'); if (w1) w1.disabled = !idle || state.watching;
  const w = $('#btn-watch');
  if (w) { w.textContent = state.watching ? 'Stop after this game' : state.watchStopping ? 'Stopping after this game…' : 'Watch non-stop'; w.disabled = !state.watching && !idle; w.classList.toggle('primary', state.watching); }
  const st = $('#status'); if (st) st.classList.toggle('thinking', state.phase === 'menace' || state.phase === 'learning');
  renderPad();
}
function setStatus(text, thinking) { const t = $('#status-text'); if (t) t.textContent = text; $('#status')?.classList.toggle('thinking', !!thinking); }

function renderScore() {
  const h = menace.history, c = (x) => h.filter((r) => r === x).length;
  $('#score').innerHTML = `<div><b>${h.length}</b><span>Games</span></div><div><b>${c('W')}</b><span>Wins</span></div><div><b>${c('D')}</b><span>Draws</span></div><div><b>${c('L')}</b><span>Losses</span></div>`;
}

// bead table for a box, seen from a given orientation t (0 = the box's own drawing)
function beadRows(box, { t = 0, counts = box.beads, chosen = null, change = null } = {}) {
  const tot = counts.reduce((a, b) => a + b, 0) || 1;
  return `<div class="beads">${box.moves.map((m) => {
    const n = counts[m], pct = Math.round((n / tot) * 100);
    const real = TRANSFORMS[t].inv[m];
    const ch = change && change.bead === m ? ` <span class="delta ${change.delta >= 0 ? 'up' : 'down'}">${change.delta >= 0 ? '+' : ''}${change.delta}</span>` : '';
    return `<div class="bead-row ${chosen === m ? 'chosen' : ''}">
      ${swatchImg(m)}
      <span class="nm">${pname(m)}<small>${t ? 'plays ' + SQUARE_NAMES[real] : SQUARE_NAMES[m]}</small></span>
      <span class="bar"><i style="width:${(n / tot) * 100}%;background-image:url(${tileURL(m)})"></i></span>
      <span class="num">${n} · ${pct}%${ch}</span></div>`;
  }).join('')}</div>`;
}

function renderDecision() {
  const el = $('#decision');
  const ld = state.lastDecision;
  if (!ld) { el.innerHTML = '<div class="empty-note">Each time MENACE moves, its matchbox and beads appear here.</div>'; return; }
  const { d } = ld.rec, box = d.box, T = TRANSFORMS[d.t];
  const inv = TRANSFORMS.findIndex((x) => x.map.every((v, i) => T.inv[i] === v));
  const ident = new Array(9).fill(null); box.moves.forEach((m) => (ident[m] = m));
  const change = ld.rec.change;
  const counts = d.resign ? box.beads : d.before;
  el.innerHTML = `<div class="decision">
    <div class="head"><b>Box #${box.id + 1}</b><span>move ${box.turn} · ${counts.reduce((a, b) => a + b, 0)} beads${box.symmetric ? ' · symmetric position' : ''}</span></div>
    <div class="orient">
      <figure>${boardSVG(box.board, { size: 92, beads: ident })}<figcaption>Drawing on the box</figcaption></figure>
      <span class="arrow">→</span>
      <figure class="spin">${boardSVG(box.board, { size: 92, beads: ident, highlight: ld.chosen ? d.bead : undefined })}<figcaption>Turned to match the board</figcaption></figure>
    </div>
    <p class="explain">${d.t === 0 ? 'The board matches the drawing exactly, so each bead plays its own square.' : `The real board is <strong>${T.label}</strong> this drawing, so MENACE turns the drawing (and each bead's square) to match.`}${box.symmetric ? ' The position is symmetric, so mirror-image moves share a single bead pattern.' : ''}</p>
    ${d.resign ? '<p class="explain"><strong>This box is empty, so MENACE resigns.</strong></p>' : beadRows(box, { t: d.t, counts: change ? box.beads : counts, chosen: ld.chosen ? d.bead : null, change })}
    ${change ? `<p class="explain" style="margin-top:8px">After the game: the ${pname(change.bead)} count went from ${change.before} to ${change.after}.</p>` : ''}
  </div>`;
  const fig = $('.orient .spin .board-svg', el);
  if (fig && d.t !== 0) requestAnimationFrame(() => requestAnimationFrame(() => (fig.style.transform = TRANSFORMS[inv].css)));
}

function renderTimeline() {
  const el = $('#timeline');
  if (!el) return;
  if (!state.records.length) { el.innerHTML = '<li>No moves yet.</li>'; return; }
  el.innerHTML = state.records.map((r) => {
    if (r.d.forced) return `<li>${boardSVG(r.board || state.board, { size: 30 })} Move 9: last square, no box needed</li>`;
    if (r.d.resign) return `<li>${boardSVG(r.d.box.board, { size: 30 })} Box #${r.d.box.id + 1} was empty, so MENACE resigned</li>`;
    const c = r.change;
    const delta = c ? ` <span class="delta ${c.delta >= 0 ? 'up' : 'down'}">${c.delta >= 0 ? '+' : ''}${c.delta}</span>` : '';
    return `<li>${boardSVG(r.d.box.board, { size: 30 })} Box #${r.d.box.id + 1} → ${swatchImg(r.d.bead, 18)} ${pname(r.d.bead)} → ${SQUARE_NAMES[r.d.square]}${delta}</li>`;
  }).join('');
}

// stacked columns: share of wins / draws / losses per block of games
function renderTrainChart() {
  const el = $('#train-chart');
  if (!el) return;
  const h = menace.history, n = h.length;
  if (n < 5) { el.innerHTML = '<div class="empty-note">Play or train a few games to see MENACE learn.</div>'; return; }
  const blocks = Math.min(40, Math.ceil(n / 5));
  const size = Math.ceil(n / blocks);
  const data = [];
  for (let s = 0; s < n; s += size) {
    const seg = h.slice(s, s + size);
    const c = (x) => seg.filter((r) => r === x).length;
    data.push({ from: s + 1, to: s + seg.length, W: c('W'), D: c('D'), L: c('L'), n: seg.length });
  }
  const W = 360, H = 190, pl = 30, pr = 6, pt = 8, pb = 24;
  const cw = (W - pl - pr) / data.length, gap = Math.min(2, cw * 0.2);
  const y = (v) => pt + (1 - v) * (H - pt - pb);
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Share of wins, draws and losses per block of ${size} games">
    <defs>
      <pattern id="tx-draw" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="5" height="5" fill="var(--draw)"/><line x1="0" y1="0" x2="0" y2="5" stroke="rgba(0,0,0,.35)" stroke-width="1.6"/></pattern>
      <pattern id="tx-loss" width="5" height="5" patternUnits="userSpaceOnUse"><rect width="5" height="5" fill="var(--loss)"/><circle cx="2.5" cy="2.5" r="1" fill="rgba(0,0,0,.4)"/></pattern>
    </defs>
    <g class="grid">${[0, 0.25, 0.5, 0.75, 1].map((v) => `<line x1="${pl}" x2="${W - pr}" y1="${y(v)}" y2="${y(v)}"/>`).join('')}</g>
    <g class="axis">${[0, 0.5, 1].map((v) => `<text x="${pl - 5}" y="${y(v) + 3.5}" text-anchor="end">${v * 100}%</text>`).join('')}
      <text x="${pl}" y="${H - 6}">game 1</text><text x="${W - pr}" y="${H - 6}" text-anchor="end">game ${n}</text></g>`;
  data.forEach((b, i) => {
    const x = pl + i * cw + gap / 2, w = Math.max(1, cw - gap);
    let acc = 0;
    for (const [k, fill] of [['W', 'var(--win)'], ['D', 'url(#tx-draw)'], ['L', 'url(#tx-loss)']]) {
      const v = b[k] / b.n;
      if (v > 0) {
        const y0 = y(acc), y1 = y(acc + v);
        svg += `<rect x="${x}" y="${y1 + (acc + v < 1 ? 1 : 0)}" width="${w}" height="${Math.max(0, y0 - y1 - (acc + v < 1 ? 1 : 0) - (acc > 0 ? 1 : 0))}" fill="${fill}" rx="${acc + v >= 0.999 ? Math.min(3, w / 3) : 0}"/>`;
      }
      acc += v;
    }
    svg += `<rect class="hit" data-i="${i}" x="${pl + i * cw}" y="${pt}" width="${cw}" height="${H - pt - pb}" fill="transparent"/>`;
  });
  svg += '</svg>';
  const last = data[data.length - 1];
  el.innerHTML = `<div class="chart-legend"><span><i style="background:var(--win)"></i>Win</span><span><i style="background:repeating-linear-gradient(45deg,var(--draw) 0 3px,#8a3a17 3px 5px)"></i>Draw</span><span><i style="background:radial-gradient(circle,#0c4f38 30%,var(--loss) 34%) 0 0/5px 5px"></i>Loss</span></div>
    <div class="chart-wrap chart">${svg}<div class="chart-tip" hidden></div></div>
    <p class="hint">Each column is a block of ${size} game${size > 1 ? 's' : ''}. Latest block: ${last.W} win${last.W === 1 ? '' : 's'}, ${last.D} draw${last.D === 1 ? '' : 's'}, ${last.L} loss${last.L === 1 ? '' : 'es'}.</p>
    <details class="table-view"><summary>Show as table</summary><table><tr><th>Games</th><th>Wins</th><th>Draws</th><th>Losses</th></tr>
    ${data.map((b) => `<tr><td>${b.from}–${b.to}</td><td>${b.W}</td><td>${b.D}</td><td>${b.L}</td></tr>`).join('')}</table></details>`;
  const tip = $('.chart-tip', el), wrap = $('.chart-wrap', el);
  wrap.addEventListener('pointermove', (e) => {
    const r = e.target.closest('.hit');
    if (!r) { tip.hidden = true; return; }
    const b = data[+r.dataset.i];
    const wr = wrap.getBoundingClientRect(), rr = r.getBoundingClientRect();
    tip.hidden = false;
    tip.innerHTML = `<b>Games ${b.from}–${b.to}</b><br>${b.W} wins · ${b.D} draws · ${b.L} losses`;
    tip.style.left = Math.min(wr.width - 70, Math.max(70, rr.left - wr.left + rr.width / 2)) + 'px';
    tip.style.top = rr.top - wr.top + 4 + 'px';
  });
  wrap.addEventListener('pointerleave', () => (tip.hidden = true));
}

function renderBoxes() {
  const grid = $('#box-grid');
  if (!grid) return;
  renderFilterChips();
  let list = menace.boxes.filter((b) => matchesFilter(b, state.boxFilter));
  const s = state.boxSort;
  if (s === 'most') list.sort((a, b) => totalOf(b) - totalOf(a));
  if (s === 'least') list.sort((a, b) => totalOf(a) - totalOf(b));
  if (s === 'used') list.sort((a, b) => b.used - a.used);
  grid.innerHTML = list.length ? list.map((b) => { const st = boxState(b), isFull = totalOf(b) >= FULL_AT, gone = world.unreachable.has(b.id); return `<button class="box-card ${state.selectedBox === b.id ? 'sel' : ''} st-${st} ${isFull ? 'is-full' : ''} ${gone ? 'unreach' : ''}" data-box="${b.id}" aria-label="Box ${b.id + 1}, ${totalOf(b)} beads${STATE_NOTE[st] ? ', ' + STATE_NOTE[st] : ''}">${boardSVG(b.board, { size: 52 })}#${b.id + 1} · ${totalOf(b)}●${[STATE_TAG[st], isFull && st !== 'full' ? 'full' : '', gone ? 'unreachable' : ''].filter(Boolean).map((t) => `<small>${t}</small>`).join('')}</button>`; }).join('') : '<div class="empty-note">No boxes match.</div>';
  const det = $('#box-detail');
  if (state.selectedBox == null) { det.innerHTML = ''; return; }
  const b = menace.boxes[state.selectedBox];
  const ident = new Array(9).fill(null); b.moves.forEach((m) => (ident[m] = m));
  const init = menace.config.initial[b.stage];
  det.innerHTML = `<div class="box-detail">
    <div class="top">${boardSVG(b.board, { size: 110, beads: ident })}
      <div><h2 style="margin:0">Box #${b.id + 1}</h2><p style="margin:2px 0 0">MENACE's move ${b.turn}<br>${totalOf(b)} beads · started with ${init} per move<br>used in ${b.used} game${b.used === 1 ? '' : 's'}</p></div></div>
    <h3>Beads</h3>${beadRows(b)}
    <p class="explain">${b.symmetric ? 'This position is symmetric, so only one of each set of mirror-image moves gets beads. ' : ''}${totalOf(b) === 0 ? 'This box is empty: MENACE has learned that every move here loses.' : ''}${world.unreachable.has(b.id) ? ' MENACE can no longer reach this position: the boxes before it have run out of beads for every move that leads here, so these beads will never be drawn unless those boxes change.' : ''}${totalOf(b) > VISIBLE_CAP ? `Too many beads to fit, so the tray shows a ${VISIBLE_CAP}-bead sample in the same proportions.` : ''}</p>
    <div class="btn-row"><button class="btn" id="btn-putback">Put it back</button></div></div>`;
  $('#btn-putback').addEventListener('click', () => putBackByUser());
}

// ---- box categories: filter the grid and light the matching boxes up in the cabinet
const STATE_NOTE = { empty: 'Empty: every move here has lost', single: 'Only one bead pattern left', full: `Full: ${FULL_AT}+ beads`, normal: '' };
const STATE_TAG = { empty: 'empty', single: 'one pattern', full: 'full', normal: '' };
const BOX_FILTERS = [
  ['all', 'All'], ['stage0', 'Move 1'], ['stage1', 'Move 3'], ['stage2', 'Move 5'], ['stage3', 'Move 7'],
  ['empty', 'Empty'], ['single', 'One pattern left'], ['full', 'Full'], ['unreachable', 'Unreachable'], ['unused', 'Never used'],
];
const FILTER_NOTE = {
  all: 'Pick a group to light up those boxes in the cabinet.',
  empty: 'Empty boxes: every move from these positions has lost. Their labels go dark and hatched.',
  single: 'MENACE has settled on one move here: only one bead pattern is left. The label shows that bead large.',
  full: `Boxes holding the most they can, ${FULL_AT} beads. Their labels get a heavy black border.`,
  unused: 'Positions MENACE has never reached in a game.',
  unreachable: 'Positions MENACE can no longer get to: earlier boxes have run out of beads for every move that leads here. Their labels are washed out with a dashed outline.',
};
function matchesFilter(b, f) {
  if (f === 'all') return true;
  if (f.startsWith('stage')) return b.stage === +f.slice(5);
  if (f === 'unused') return b.used === 0;
  if (f === 'full') return totalOf(b) >= FULL_AT;
  if (f === 'unreachable') return world.unreachable.has(b.id);
  return boxState(b) === f;
}
function renderFilterChips() {
  const el = $('#box-filters');
  if (!el) return;
  el.innerHTML = BOX_FILTERS.map(([k, l]) => {
    const n = k === 'all' ? menace.boxes.length : menace.boxes.filter((b) => matchesFilter(b, k)).length;
    return `<button class="chip" data-filter="${k}" aria-pressed="${state.boxFilter === k}">${l} <span class="n">${n}</span></button>`;
  }).join('');
  const st = state.boxFilter;
  $('#filter-note').textContent = (FILTER_NOTE[st] || `Boxes for MENACE's move ${STAGE_TURNS[+st.slice(5)]}.`) + (st === 'all' ? '' : ' The highlight is off while a box is pulled out, and comes back when it goes back in.');
}
// light up the boxes in the current group (without pulling any out) while the Boxes tab is open
function applyCabinetView(on, fly = false) {
  if (!world || state.training) return;
  world.clearLit();
  const f = state.boxFilter;
  if (!on || f === 'all') { world.setDimmed(null); return; }
  const ids = menace.boxes.filter((b) => matchesFilter(b, f)).map((b) => b.id);
  world.setDimmed(ids);
  for (const id of ids) world.lightSlot(id, '#ffc94d');
  if (fly) {
    if (!state.inspecting) world.go('cabinet', null, 1.2, true);
    const label = BOX_FILTERS.find(([k]) => k === f)[1].toLowerCase();
    caption('Cabinet', ids.length ? `${ids.length} box${ids.length === 1 ? '' : 'es'} lit up: <b>${label}</b>. Hover over one to see its position; click to pull it out.` : `No boxes in this group (<b>${label}</b>) right now.`);
  }
}
// small rendered examples of each label style
function renderBoxKey() {
  const el = $('#box-key');
  if (!el) return;
  const b0 = menace.boxes[13] || menace.boxes[0];
  const fake = (beads) => ({ ...b0, beads });
  const normal = new Array(9).fill(0); b0.moves.forEach((m) => (normal[m] = 2));
  const one = new Array(9).fill(0); one[b0.moves[0]] = 7;
  const full = new Array(9).fill(0); b0.moves.forEach((m, i) => (full[m] = [30, 13, 6, 3, 2, 1, 1, 0][i] ?? 0));
  const oneFull = new Array(9).fill(0); oneFull[b0.moves[0]] = FULL_AT;
  const ex = [
    ['normal', normal, 'Ordinary box: drawing, number and bead count.'],
    ['empty', new Array(9).fill(0), 'Empty: dark and hatched, with a greyed sleeve.'],
    ['single', one, 'One pattern left: MENACE has settled on that move, shown large.'],
    ['full', full, `Full (${FULL_AT} beads): heavy black border.`],
    ['both', oneFull, 'Settled and full: both at once.'],
    ['unreachable', normal, 'Unreachable: washed out with a dashed outline. Earlier boxes never play into this position any more.', true],
  ];
  el.innerHTML = ex.map(([, beads, text, unreachable]) => {
    const c = document.createElement('canvas'); c.width = 360; c.height = 200;
    const box = fake(beads);
    drawEndLabel(c.getContext('2d'), 0, 0, 360, 200, box, beads.reduce((a, x) => a + x, 0), { unreachable });
    return `<div class="key-row"><img src="${c.toDataURL()}" width="108" height="60" alt=""><span>${text}</span></div>`;
  }).join('');
}

function renderLearnRewards() {
  const el = $('#learn-rewards');
  if (!el) return;
  const r = menace.config.reward, f = (v) => (v > 0 ? '+' + v : v === 0 ? '0' : '−' + -v);
  el.innerHTML = `<div><b>${f(r.win)}</b>Win</div><div><b>${f(r.draw)}</b>Draw</div><div><b>${f(r.loss)}</b>Loss</div>`;
}

function learnHTML() {
  return `
  <h2>How MENACE learns</h2>
  <p class="lede">A machine that learns from experience, built from matchboxes because computers were hard to come by.</p>
  <div class="chapter"><span class="num">Chapter 1</span><h4>A computer made of matchboxes</h4>
    <p>In 1961 <strong>Donald Michie</strong>, a British researcher who had worked on wartime codebreaking at Bletchley Park, wanted to show that a machine could learn a game just by playing it. Without a computer to hand, he built one from <strong>304 matchboxes</strong> and coloured beads, and called it MENACE: the <em>Matchbox Educable Noughts And Crosses Engine</em>.</p>
    <button class="btn show" data-show="cabinet">Show me the cabinet</button></div>
  <div class="chapter"><span class="num">Chapter 2</span><h4>One box for every position</h4>
    <p>Each box is labelled with one position MENACE might face on its turn: <strong>1</strong> box for its first move, <strong>12</strong> for its second, <strong>108</strong> for its third and <strong>183</strong> for its fourth. On its fifth move only one square is left, so no box is needed.</p>
    <p>Positions that are rotations or mirror images of each other share a box. That is how thousands of positions shrink to just 304.</p>
    <button class="btn show" data-show="first">Open box #1</button></div>
  <div class="chapter"><span class="num">Chapter 3</span><h4>Beads are the strategy</h4>
    <p>Each bead pattern stands for one square of the box's drawing (see the <strong>bead key</strong>). The more beads of a pattern, the more likely MENACE is to play there. Box #1 only needs three patterns, for corner, edge and centre, because every corner is the same move by symmetry.</p>
    <p>New boxes start with <strong>4, 3, 2 and 1</strong> beads per move for MENACE's moves 1, 3, 5 and 7. Late-game boxes start with few beads, so a single loss can wipe out a bad move. Early boxes change slowly, because they are reached from many different games.</p></div>
  <div class="chapter"><span class="num">Chapter 4</span><h4>Making a move</h4>
    <ul><li>Find the box whose drawing matches the board, perhaps rotated or flipped.</li><li>Shake it and draw one bead without looking.</li><li>Play the square that bead names, turned to match the board if the drawing was rotated. The board lights up with each bead's square while a box is open.</li><li>Set the bead aside in front of its box until the game ends.</li></ul>
    <button class="btn show" data-show="play">Play a game</button></div>
  <div class="chapter"><span class="num">Chapter 5</span><h4>Learning from the result</h4>
    <p>When the game ends, <strong>every box MENACE used</strong> is updated:</p>
    <div class="rewards" id="learn-rewards"></div>
    <p>A win returns the drawn bead plus three more of the same pattern, and a draw adds one. A loss confiscates the bead. A box holds at most ${menace.config.capacity} beads: when a full box wins, beads of its other moves are taken out at random to make room, so the winning move still gains ground. MENACE can't tell <em>which</em> move was the mistake, so every move in a game shares the credit or blame. Over many games, good moves keep turning up in wins and bad ones in losses, and the statistics sort it out. This is the <strong>credit-assignment problem</strong>, which every learning system has to solve.</p></div>
  <div class="chapter"><span class="num">Chapter 6</span><h4>Running out of beads</h4>
    <p>If every bead in a box has been confiscated, every move from that position has lost. Michie's rule was simple: MENACE <strong>resigns</strong>. That punishes the box one move earlier, which pushes the lesson back up the game. Against a perfect opponent, though, the very first box can empty and MENACE would resign every game. So this replica makes one exception: box #1 is refilled when it runs out (switch to the original rule in Settings). Every other box stays empty, and reaching it means MENACE resigns.</p></div>
  <div class="chapter"><span class="num">Chapter 7</span><h4>From matchboxes to modern AI</h4>
    <p>MENACE is an early example of <strong>reinforcement learning</strong>. The beads are its <em>policy</em> (how likely each move is), the game result is its <em>reward</em>, and the bead update is its <em>learning rule</em>. Drawing at random gives <em>exploration</em> for free: unlikely moves still get tried now and then.</p>
    <div class="callout">The end-of-game update isn't backpropagation: there are no gradients or layers. It tackles the same core question, though: how much did each earlier decision contribute to the result? Modern systems replace 304 boxes with a neural network that can generalise to positions it has never seen.</div>
    <button class="btn show" data-show="train">Train it 1,000 games</button></div>`;
}

async function showMe(what) {
  if (what === 'cabinet') { await putBackInspect(); world.go('cabinet', null, 1.4, true); caption('Cabinet', 'The 304 boxes, grouped by which of MENACE\'s moves they serve. Hover over a box to see its position; click to inspect it.'); }
  if (what === 'first') inspect(0);
  if (what === 'play') { setTab('play'); if (state.phase === 'idle') playGame('human'); }
  if (what === 'train') { setTab('train'); fastTrain(1000); }
}
