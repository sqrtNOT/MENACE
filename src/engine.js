// MENACE engine — pure logic, no DOM. Board cells: 0 empty, 1 = X (MENACE), 2 = O (opponent).
// Squares are numbered 0..8 row-major:  0 1 2 / 3 4 5 / 6 7 8

export const EMPTY = 0, X = 1, O = 2;

export const LINES = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8],
  [0, 3, 6], [1, 4, 7], [2, 5, 8],
  [0, 4, 8], [2, 4, 6],
];

export function winner(b) {
  for (const [a, c, d] of LINES) if (b[a] && b[a] === b[c] && b[a] === b[d]) return b[a];
  return 0;
}
export function winningLine(b) {
  for (const l of LINES) if (b[l[0]] && b[l[0]] === b[l[1]] && b[l[0]] === b[l[2]]) return l;
  return null;
}
export const isFull = (b) => b.every((v) => v !== EMPTY);
export const emptySquares = (b) => b.reduce((a, v, i) => (v === EMPTY ? (a.push(i), a) : a), []);

// ---- Symmetry -------------------------------------------------------------
// Each transform maps a square index i to the index it moves to. The label says how the board looks
// from the drawing (drawing = transform of the board), so the quarter turns read the other way round.
const rc = (i) => [Math.floor(i / 3), i % 3];
const idx = (r, c) => r * 3 + c;
const T_FUNCS = [
  { name: 'identity', label: 'the same as', css: 'none', f: (r, c) => [r, c] },
  { name: 'rot90', label: 'rotated 90° anticlockwise from', css: 'rotate(90deg)', f: (r, c) => [c, 2 - r] },
  { name: 'rot180', label: 'rotated 180° from', css: 'rotate(180deg)', f: (r, c) => [2 - r, 2 - c] },
  { name: 'rot270', label: 'rotated 90° clockwise from', css: 'rotate(-90deg)', f: (r, c) => [2 - c, r] },
  { name: 'flipH', label: 'a left–right mirror of', css: 'scaleX(-1)', f: (r, c) => [r, 2 - c] },
  { name: 'flipV', label: 'a top–bottom mirror of', css: 'scaleY(-1)', f: (r, c) => [2 - r, c] },
  { name: 'diag', label: 'a diagonal mirror of', css: 'matrix(0,1,1,0,0,0)', f: (r, c) => [c, r] },
  { name: 'anti', label: 'an anti-diagonal mirror of', css: 'matrix(0,-1,-1,0,0,0)', f: (r, c) => [2 - c, 2 - r] },
];
export const TRANSFORMS = T_FUNCS.map((t) => {
  const map = Array.from({ length: 9 }, (_, i) => idx(...t.f(...rc(i))));
  const inv = new Array(9);
  map.forEach((to, from) => (inv[to] = from));
  return { ...t, map, inv };
});

export function applyT(t, b) {
  const out = new Array(9);
  for (let i = 0; i < 9; i++) out[TRANSFORMS[t].map[i]] = b[i];
  return out;
}
export const keyOf = (b) => b.join('');

// Canonical = lexicographically largest key among the 8 symmetric boards.
// Returns { key, t } with canonical = applyT(t, board).
export function canonical(b) {
  let best = null, bt = 0;
  for (let t = 0; t < 8; t++) {
    const k = keyOf(applyT(t, b));
    if (best === null || k > best) { best = k; bt = t; }
  }
  return { key: best, t: bt };
}

// ---- Box generation -------------------------------------------------------
export const STAGE_TURNS = [1, 3, 5, 7];

// Generate every position where X is to move, the game isn't over and there is a real choice
// (more than one empty square), reduced by symmetry. Michie's count: 304.
export function generateBoxes() {
  const seen = new Map();
  const order = [];
  const walk = (b, toMove) => {
    if (winner(b) || isFull(b)) return;
    if (toMove === X) {
      const empties = emptySquares(b);
      if (empties.length > 1) {
        const { key } = canonical(b);
        if (!seen.has(key)) {
          const cb = key.split('').map(Number);
          seen.set(key, true);
          order.push(cb);
        }
      }
    }
    for (const s of emptySquares(b)) {
      const nb = b.slice();
      nb[s] = toMove;
      walk(nb, toMove === X ? O : X);
    }
  };
  walk(new Array(9).fill(0), X);
  // sort by stage, then key (descending, so the "fullest-looking" boards group nicely)
  order.sort((a, c) => {
    const pa = a.filter(Boolean).length, pc = c.filter(Boolean).length;
    if (pa !== pc) return pa - pc;
    const ka = keyOf(a), kc = keyOf(c);
    return ka < kc ? 1 : ka > kc ? -1 : 0;
  });
  return order.map((board, id) => {
    const pieces = board.filter(Boolean).length;
    const stage = pieces / 2; // 0..3
    // moves reduced by the position's own symmetry: keep one representative per orbit
    const stab = [];
    for (let t = 0; t < 8; t++) if (keyOf(applyT(t, board)) === keyOf(board)) stab.push(t);
    const moves = [];
    const covered = new Set();
    for (const s of emptySquares(board)) {
      if (covered.has(s)) continue;
      moves.push(s);
      for (const t of stab) covered.add(TRANSFORMS[t].map[s]);
    }
    return { id, key: keyOf(board), board, stage, turn: STAGE_TURNS[stage], moves, symmetric: stab.length > 1 };
  });
}

// ---- The machine ----------------------------------------------------------
export const DEFAULT_CONFIG = {
  initial: [4, 3, 2, 1], // beads per move in stage 1..4 boxes (Michie)
  reward: { win: 3, draw: 1, loss: -1 },
  emptyBox: 'refill', // box #1 only: 'refill' (keeps learning) or 'resign' (Michie's original rule). Any other empty box always resigns.
  capacity: 56, // a matchbox tray holds this many beads; a full box makes room for new beads
};

// largest-remainder scaling of bead counts to a budget; every non-zero move keeps at least one bead
export function sampleCounts(counts, cap) {
  const total = counts.reduce((a, b) => a + b, 0);
  if (total <= cap) return counts.slice();
  const nz = counts.filter((c) => c > 0).length;
  const budget = cap - nz;
  const raw = counts.map((c) => (c > 0 ? (c / total) * budget : 0));
  const out = counts.map((c, i) => (c > 0 ? 1 + Math.floor(raw[i]) : 0));
  let left = cap - out.reduce((a, b) => a + b, 0);
  const rem = raw.map((r, i) => [r - Math.floor(r), i]).sort((a, b) => b[0] - a[0]);
  for (const [, i] of rem) { if (left <= 0) break; if (counts[i] > 0) { out[i]++; left--; } }
  return out;
}

export class Menace {
  constructor(config = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config, reward: { ...DEFAULT_CONFIG.reward, ...(config.reward || {}) } };
    this.boxes = generateBoxes();
    this.byKey = new Map(this.boxes.map((b) => [b.key, b]));
    this.reset();
  }

  reset() {
    this.resetBoxes();
    this.history = []; // 'W' | 'D' | 'L'
  }
  // every box back to its starting beads (the game record is kept)
  resetBoxes() {
    for (const box of this.boxes) {
      box.beads = new Array(9).fill(0);
      for (const m of box.moves) box.beads[m] = this.config.initial[box.stage];
      box.used = 0;
    }
  }

  total(box) { return box.beads.reduce((a, c) => a + c, 0); }

  // Locate the box for an actual board. Returns { box, t } where box.board = applyT(t, board).
  lookup(board) {
    const { key, t } = canonical(board);
    const box = this.byKey.get(key);
    return box ? { box, t } : null;
  }

  // Draw a bead at random: probability proportional to bead count.
  draw(box, rng = Math.random) {
    const tot = this.total(box);
    if (tot <= 0) return null;
    let r = rng() * tot;
    for (let s = 0; s < 9; s++) {
      r -= box.beads[s];
      if (r < 0) return s;
    }
    return box.moves[box.moves.length - 1];
  }

  // An empty box makes MENACE resign (Michie's rule). The one exception is box #1, the opening
  // box: against a perfect player it can empty for good, and then MENACE would resign every game,
  // so by default it is refilled instead. Every other empty box stays empty.
  refills(box) { return box.stage === 0 && this.config.emptyBox === 'refill'; }

  // Decide a move. Returns a decision record describing everything that happened.
  decide(board, rng = Math.random) {
    const empties = emptySquares(board);
    if (empties.length === 1) return { forced: true, square: empties[0] };
    const { box, t } = this.lookup(board);
    if (this.total(box) === 0) {
      if (this.refills(box)) {
        for (const m of box.moves) box.beads[m] = this.config.initial[box.stage];
        const bead = this.draw(box, rng);
        return { box, t, bead, square: TRANSFORMS[t].inv[bead], refilled: true, before: box.beads.slice() };
      }
      return { box, t, resign: true };
    }
    const before = box.beads.slice();
    const bead = this.draw(box, rng);
    return { box, t, bead, square: TRANSFORMS[t].inv[bead], before };
  }

  // Reinforce every box used this game. moves: decision records. result: 'W' | 'D' | 'L'
  learn(moves, result, rng = Math.random) {
    const delta = result === 'W' ? this.config.reward.win : result === 'D' ? this.config.reward.draw : this.config.reward.loss;
    const changes = [];
    for (const m of moves) {
      if (!m.box || m.bead == null) continue;
      const box = m.box;
      const before = box.beads[m.bead];
      const after = Math.max(0, before + delta);
      // a full box makes room: take out beads of other moves, picked blind like a draw
      const evicted = [];
      let over = this.total(box) - before + after - this.config.capacity;
      while (over > 0) {
        const others = box.moves.filter((x) => x !== m.bead && box.beads[x] > 0);
        const pool = others.reduce((a, x) => a + box.beads[x], 0);
        if (!pool) break;
        let r = rng() * pool, pick = others[others.length - 1];
        for (const x of others) { r -= box.beads[x]; if (r < 0) { pick = x; break; } }
        box.beads[pick]--; over--;
        const e = evicted.find((x) => x.bead === pick);
        if (e) e.n++; else evicted.push({ bead: pick, n: 1 });
      }
      const others = this.total(box) - before;
      box.beads[m.bead] = Math.max(0, Math.min(after, this.config.capacity - others));
      box.used++;
      changes.push({ box, bead: m.bead, before, after: box.beads[m.bead], delta: box.beads[m.bead] - before, evicted });
    }
    this.history.push(result);
    return changes;
  }
  // squeeze a box down to capacity, keeping its proportions
  fit(box) {
    const counts = sampleCounts(box.beads, this.config.capacity);
    box.beads = counts;
  }

  serialize() {
    return JSON.stringify({ v: 1, config: this.config, beads: this.boxes.map((b) => b.moves.map((m) => b.beads[m])), used: this.boxes.map((b) => b.used), history: this.history.join('') });
  }
  // Load a save (from this browser or a file). Everything is checked before anything changes, so a
  // bad file throws and leaves this machine as it was.
  load(json) {
    const d = JSON.parse(json);
    const count = (n) => Number.isInteger(n) && n >= 0;
    const int = (n, lo, hi) => Number.isInteger(n) && n >= lo && n <= hi;
    const bad = (why) => { throw new Error(`not a MENACE save: ${why}`); };
    if (!d || d.v !== 1) bad('unknown format');
    if (!Array.isArray(d.beads) || d.beads.length !== this.boxes.length) bad('wrong number of boxes');
    this.boxes.forEach((b, i) => {
      const row = d.beads[i];
      if (!Array.isArray(row) || row.length > b.moves.length || !row.every(count)) bad(`box ${i + 1}`);
    });
    if (d.used != null && (!Array.isArray(d.used) || !d.used.every(count))) bad('usage counts');
    if (d.history != null && (typeof d.history !== 'string' || !/^[WDL]*$/.test(d.history))) bad('game record');
    // settings: keep the ones that make sense, ignore the rest (maxBeads came from older saves)
    const c = d.config || {}, config = { ...this.config, reward: { ...this.config.reward } };
    if (Array.isArray(c.initial) && c.initial.length === 4 && c.initial.every((n) => int(n, 1, 20))) config.initial = c.initial.slice();
    for (const [k, lo, hi] of [['win', 0, 10], ['draw', -5, 10], ['loss', -10, 0]]) if (int(c.reward?.[k], lo, hi)) config.reward[k] = c.reward[k];
    if (c.emptyBox === 'refill' || c.emptyBox === 'resign') config.emptyBox = c.emptyBox;
    if (int(c.capacity, 1, 1000)) config.capacity = c.capacity;
    this.config = config;
    this.boxes.forEach((b, i) => {
      b.beads = new Array(9).fill(0);
      b.moves.forEach((m, j) => (b.beads[m] = d.beads[i][j] ?? 0));
      b.used = d.used?.[i] ?? 0;
      this.fit(b); // older saves could grow without limit
    });
    this.history = d.history ? d.history.split('') : [];
  }
}

// ---- Opponents ------------------------------------------------------------
const memo = new Map();
// minimax value from the perspective of `player` to move: +1 win, 0 draw, -1 loss
function negamax(b, player) {
  const k = keyOf(b) + player;
  if (memo.has(k)) return memo.get(k);
  const w = winner(b);
  let v;
  if (w) v = w === player ? 1 : -1;
  else if (isFull(b)) v = 0;
  else {
    v = -2;
    for (const s of emptySquares(b)) {
      b[s] = player;
      v = Math.max(v, -negamax(b, player === X ? O : X));
      b[s] = 0;
    }
  }
  memo.set(k, v);
  return v;
}
export function bestMoves(b, player) {
  let best = -2, moves = [];
  for (const s of emptySquares(b)) {
    const nb = b.slice();
    nb[s] = player;
    const v = -negamax(nb, player === X ? O : X);
    if (v > best) { best = v; moves = [s]; } else if (v === best) moves.push(s);
  }
  return moves;
}
const pick = (arr, rng) => arr[Math.floor(rng() * arr.length)];

export const OPPONENTS = {
  random: { name: 'Random player', blurb: 'Picks any empty square.', move: (b, rng = Math.random) => pick(emptySquares(b), rng) },
  sloppy: { name: 'Sloppy expert', blurb: 'Plays perfectly 70% of the time, randomly otherwise.', move: (b, rng = Math.random) => (rng() < 0.7 ? pick(bestMoves(b, O), rng) : pick(emptySquares(b), rng)) },
  perfect: { name: 'Perfect player', blurb: 'Never loses. The best MENACE can do is draw.', move: (b, rng = Math.random) => pick(bestMoves(b, O), rng) },
};

// Play a whole game instantly (for fast training). Returns 'W' | 'D' | 'L'.
export function playFast(menace, opponentMove, rng = Math.random) {
  return playTraced(menace, opponentMove, rng).result;
}

// Play and learn from one game, returning every ply so it can be replayed on screen.
// plies: [{ player: X|O, square, d? }] (d = MENACE's decision record), changes: from learn().
export function playTraced(menace, opponentMove, rng = Math.random) {
  const b = new Array(9).fill(0);
  const moves = [], plies = [];
  let turn = X, result;
  for (;;) {
    if (turn === X) {
      const d = menace.decide(b, rng);
      if (d.resign) { plies.push({ player: X, square: -1, d }); result = 'L'; break; }
      moves.push(d);
      plies.push({ player: X, square: d.square, d });
      b[d.square] = X;
    } else {
      const sq = opponentMove(b, rng);
      plies.push({ player: O, square: sq });
      b[sq] = O;
    }
    const w = winner(b);
    if (w) { result = w === X ? 'W' : 'L'; break; }
    if (isFull(b)) { result = 'D'; break; }
    turn = turn === X ? O : X;
  }
  const changes = menace.learn(moves, result);
  return { result, plies, changes, board: b };
}

// How a box looks in the cabinet: 'empty', 'single' (only one move left with beads), 'full'
// (more beads than a tray can show) or 'normal'.
export const FULL_AT = DEFAULT_CONFIG.capacity;
export function boxState(box) {
  let total = 0, nz = 0;
  for (const m of box.moves) { total += box.beads[m]; if (box.beads[m] > 0) nz++; }
  if (total === 0) return 'empty';
  if (nz === 1 && box.moves.length > 1) return 'single';
  if (total >= FULL_AT) return 'full';
  return 'normal';
}

// Which boxes can MENACE still reach? Walk every game it could play from its current beads (only
// moves that still have beads), against every possible reply. Symmetric positions share a box and
// have the same futures, so each box is expanded once. Returns a Set of box ids.
export function reachableBoxes(menace) {
  const out = new Set();
  const stack = [new Array(9).fill(EMPTY)];
  while (stack.length) {
    const b = stack.pop();
    if (emptySquares(b).length <= 1) continue; // MENACE's last move is forced: no box
    const { box, t } = menace.lookup(b);
    if (out.has(box.id)) continue;
    out.add(box.id);
    let moves = box.moves.filter((m) => box.beads[m] > 0);
    if (!moves.length) moves = menace.refills(box) ? box.moves : []; // resign: game over
    for (const m of moves) {
      const b1 = b.slice(); b1[TRANSFORMS[t].inv[m]] = X;
      if (winner(b1) || isFull(b1)) continue;
      for (const o of emptySquares(b1)) {
        const b2 = b1.slice(); b2[o] = O;
        if (!winner(b2)) stack.push(b2);
      }
    }
  }
  return out;
}
