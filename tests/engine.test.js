import assert from 'node:assert/strict';
import { generateBoxes, Menace, OPPONENTS, playFast, applyT, canonical, TRANSFORMS, reachableBoxes } from '../src/engine.js';

const boxes = generateBoxes();
const perStage = [0, 0, 0, 0];
boxes.forEach((b) => perStage[b.stage]++);
console.log('boxes', boxes.length, perStage, 'first box moves', boxes[0].moves);
assert.equal(boxes.length, 304);
assert.deepEqual(perStage, [1, 12, 108, 183]);
assert.deepEqual(boxes[0].moves.sort(), [0, 1, 4]); // corner, edge, centre

// canonical/inverse round-trip
for (let n = 0; n < 200; n++) {
  const b = Array.from({ length: 9 }, () => Math.floor(Math.random() * 3));
  const { key, t } = canonical(b);
  assert.equal(applyT(t, b).join(''), key);
  for (let s = 0; s < 9; s++) assert.equal(b[TRANSFORMS[t].inv[s]], +key[s]);
}

// learning vs random and perfect
let m = new Menace();
const tally = (arr) => arr.reduce((a, r) => ((a[r] = (a[r] || 0) + 1), a), {});
for (let i = 0; i < 3000; i++) playFast(m, OPPONENTS.random.move);
console.log('vs random, first 200:', tally(m.history.slice(0, 200)), 'last 200:', tally(m.history.slice(-200)));
m = new Menace();
for (let i = 0; i < 1500; i++) playFast(m, OPPONENTS.perfect.move);
console.log('vs perfect, first 200:', tally(m.history.slice(0, 200)), 'last 200:', tally(m.history.slice(-200)));
assert.ok(m.boxes.every((b) => m.total(b) <= m.config.capacity), 'boxes stay within capacity');
const m2 = new Menace(); m2.load(m.serialize());
assert.deepEqual(m2.boxes.map((b) => b.beads), m.boxes.map((b) => b.beads));
// an old save with huge boxes is squeezed to capacity, keeping proportions and every live move
const big = JSON.parse(m.serialize()); big.beads[0] = [10, 0, 59802]; big.config.maxBeads = 0;
const m3 = new Menace(); m3.load(JSON.stringify(big));
assert.equal(m3.total(m3.boxes[0]), 56); assert.ok(m3.boxes[0].beads[m3.boxes[0].moves[0]] >= 1);
// an empty box #1 is refilled (by default); any other empty box makes MENACE resign
{
  const mm = new Menace(), b0 = mm.boxes[0];
  b0.moves.forEach((x) => (b0.beads[x] = 0));
  const d0 = mm.decide(b0.board.slice());
  assert.ok(d0.refilled && !d0.resign && mm.total(b0) > 0, 'box #1 refills');
  const later = mm.boxes.find((b) => b.stage === 2);
  later.moves.forEach((x) => (later.beads[x] = 0));
  const d1 = mm.decide(later.board.slice());
  assert.ok(d1.resign && !d1.refilled && mm.total(later) === 0, 'other empty boxes resign and stay empty');
  b0.moves.forEach((x) => (b0.beads[x] = 0)); mm.config.emptyBox = 'resign';
  assert.ok(mm.decide(b0.board.slice()).resign, 'original rule: box #1 resigns too');
}
// reachability: a fresh MENACE can reach every box; settling box #1 on the centre cuts off the rest
const fresh = new Menace();
assert.equal(reachableBoxes(fresh).size, 304);
fresh.boxes[0].beads = [0, 0, 0, 0, 5, 0, 0, 0, 0];
const centreOnly = reachableBoxes(fresh);
assert.ok(centreOnly.size < 304 && centreOnly.has(0));
assert.ok(fresh.boxes.filter((b) => b.stage === 1 && centreOnly.has(b.id)).every((b) => b.board[4] === 1), 'only centre-opening move-3 boxes stay reachable');
console.log('reachable after centre-only opening:', centreOnly.size);

// loading a save file: a bad file is refused and leaves the machine exactly as it was
{
  const good = JSON.parse(m.serialize());
  const target = new Menace(); target.load(m.serialize());
  const snapshot = target.serialize();
  const broken = [
    'not json', '{}', '{"v":2}',
    JSON.stringify({ ...good, beads: good.beads.slice(1) }),
    JSON.stringify({ ...good, beads: good.beads.map((r, i) => (i === 100 ? [1, -2] : r)) }),
    JSON.stringify({ ...good, beads: good.beads.map((r, i) => (i === 7 ? 'lots' : r)) }),
    JSON.stringify({ ...good, history: 'WDX' }),
    JSON.stringify({ ...good, used: 'many' }),
  ];
  for (const text of broken) {
    assert.throws(() => target.load(text), `refuses ${text.slice(0, 40)}`);
    assert.equal(target.serialize(), snapshot, 'a refused file changes nothing');
  }
  // nonsense settings are ignored, sensible ones are kept
  const odd = new Menace();
  odd.load(JSON.stringify({ ...good, config: { reward: { win: 99, draw: 2, loss: 'x' }, emptyBox: 'explode', capacity: -1 } }));
  assert.deepEqual(odd.config.reward, { win: 3, draw: 2, loss: -1 });
  assert.equal(odd.config.emptyBox, 'refill');
  assert.equal(odd.config.capacity, 56);
}
console.log('ok');
