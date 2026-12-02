// Marble designs. Every marble has a colour AND a distinct surface pattern (which is also
// physically raised via a bump map), so they can be told apart without relying on colour.
// Patterns are defined as functions of a 3D direction on the sphere, so they wrap seamlessly
// and the 2D swatches in the UI are true renders of the same marble.

const TAU = Math.PI * 2;
const SQUARE_NAMES = ['top-left', 'top', 'top-right', 'left', 'centre', 'right', 'bottom-left', 'bottom', 'bottom-right'];

function fib(n) {
  const pts = [];
  const ga = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const y = 1 - (2 * (i + 0.5)) / n;
    const r = Math.sqrt(1 - y * y);
    pts.push([Math.cos(ga * i) * r, y, Math.sin(ga * i) * r]);
  }
  return pts;
}
const angle = (a, b) => Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])));
const DOTS = fib(34);
const STARS = fib(12).map((c) => {
  // tangent basis for each star centre
  const up = Math.abs(c[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
  let t = [up[1] * c[2] - up[2] * c[1], up[2] * c[0] - up[0] * c[2], up[0] * c[1] - up[1] * c[0]];
  const tl = Math.hypot(...t); t = t.map((v) => v / tl);
  const b = [c[1] * t[2] - c[2] * t[1], c[2] * t[0] - c[0] * t[2], c[0] * t[1] - c[1] * t[0]];
  return { c, t, b };
});
const AXES = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];

// f(p, lat, lon) returns a signed value in ~radians: > 0 means "pattern ink".
export const PATTERNS = [
  { name: 'Bands', color: '#E69F00', ink: '#4a2c00', desc: 'orange with dark horizontal bands',
    f: (p, lat) => Math.sin(lat * 9) / 9 },
  { name: 'Dots', color: '#56B4E9', ink: '#0d2b45', desc: 'sky blue with small dark dots',
    f: (p) => { let m = 9; for (const d of DOTS) m = Math.min(m, angle(p, d)); return 0.16 - m; } },
  { name: 'Checks', color: '#009E73', ink: '#e8fff4', desc: 'green with a pale checkerboard',
    f: (p, lat, lon) => (Math.sin(lat * 8) * Math.sin(lon * 6)) / 9 },
  { name: 'Zigzag', color: '#F0E442', ink: '#2e2a00', desc: 'yellow with dark zigzag lines',
    f: (p, lat, lon) => {
      const tri = (2 / Math.PI) * Math.asin(Math.sin(lon * 7));
      const s = Math.sin((lat + tri * 0.22) * 5);
      return 0.075 - Math.abs(Math.asin(s)) / 5;
    } },
  { name: 'Rings', color: '#0072B2', ink: '#e3f3ff', desc: 'deep blue with pale bullseye rings',
    f: (p) => {
      let m = 9; for (const a of AXES) m = Math.min(m, angle(p, a));
      return m < 0.62 ? Math.sin((m / 0.62) * Math.PI * 3 + 0.4) / 14 : -0.05;
    } },
  { name: 'Segments', color: '#D55E00', ink: '#fff0e3', desc: 'vermillion with pale beach-ball segments',
    f: (p, lat, lon) => (Math.sin(lon * 4) * Math.cos(lat)) / 4 },
  { name: 'Hatch', color: '#CC79A7', ink: '#3a0f2b', desc: 'pink-purple with dark crosshatching',
    f: (p, lat, lon) => {
      const a = Math.abs(Math.asin(Math.sin(lon * 6 + lat * 9))) / 9;
      const b = Math.abs(Math.asin(Math.sin(lon * 6 - lat * 9))) / 9;
      return 0.032 - Math.min(a, b);
    } },
  { name: 'Stars', color: '#26262b', ink: '#f4f1e6', desc: 'charcoal with pale five-point stars',
    f: (p) => {
      let best = -9;
      for (const s of STARS) {
        const d = angle(p, s.c);
        if (d > 0.5) continue;
        const x = p[0] * s.t[0] + p[1] * s.t[1] + p[2] * s.t[2];
        const y = p[0] * s.b[0] + p[1] * s.b[1] + p[2] * s.b[2];
        const th = Math.atan2(y, x);
        const r = 0.3 * (0.55 + 0.45 * Math.cos(5 * th)) ** 1.5 + 0.07;
        best = Math.max(best, r - d);
      }
      return best;
    } },
  { name: 'Waves', color: '#ECE5D5', ink: '#33302b', desc: 'ivory with dark wavy lines',
    f: (p, lat, lon) => {
      const s = Math.sin(lat * 7 + 0.9 * Math.sin(lon * 3 + lat * 2));
      return 0.05 - Math.abs(Math.asin(s)) / 7;
    } },
].map((p, i) => ({ ...p, square: i, squareName: SQUARE_NAMES[i] }));

export { SQUARE_NAMES };

const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const smooth = (e0, e1, x) => { const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };

// Equirectangular maps for the 3D marbles: colour, bump (height) and roughness.
// Mapping matches THREE.SphereGeometry UVs: u -> phi (longitude), v -> theta from the top pole.
export function makeMarbleMaps(i, W = 768, H = 384) {
  const pat = PATTERNS[i];
  const base = hex(pat.color), ink = hex(pat.ink);
  const mk = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; return c; };
  const color = mk(), bump = mk(), rough = mk();
  const cc = color.getContext('2d'), bc = bump.getContext('2d'), rc = rough.getContext('2d');
  const cd = cc.createImageData(W, H), bd = bc.createImageData(W, H), rd = rc.createImageData(W, H);
  const aa = (Math.PI / H) * 1.1;
  for (let y = 0; y < H; y++) {
    const theta = ((y + 0.5) / H) * Math.PI; // 0 at top
    const lat = Math.PI / 2 - theta;
    const sinT = Math.sin(theta), cosT = Math.cos(theta);
    for (let x = 0; x < W; x++) {
      const phi = ((x + 0.5) / W) * TAU;
      // THREE.SphereGeometry: x = -cos(phi) sin(theta), y = cos(theta), z = sin(phi) sin(theta)
      const p = [-Math.cos(phi) * sinT, cosT, Math.sin(phi) * sinT];
      const lon = Math.atan2(p[2], p[0]);
      const v = pat.f(p, lat, lon);
      const k = smooth(-aa, aa, v);
      const o = (y * W + x) * 4;
      // subtle marbling noise in the base for realism
      const n = 0.04 * Math.sin(p[0] * 13 + Math.sin(p[1] * 7) * 2) * Math.sin(p[2] * 11);
      for (let c = 0; c < 3; c++) cd.data[o + c] = Math.max(0, Math.min(255, base[c] * (1 + n) * (1 - k) + ink[c] * k));
      cd.data[o + 3] = 255;
      const h = Math.round(k * 255);
      bd.data[o] = bd.data[o + 1] = bd.data[o + 2] = h; bd.data[o + 3] = 255;
      const r = Math.round((0.18 + 0.42 * k) * 255);
      rd.data[o] = rd.data[o + 1] = rd.data[o + 2] = r; rd.data[o + 3] = 255;
    }
  }
  cc.putImageData(cd, 0, 0); bc.putImageData(bd, 0, 0); rc.putImageData(rd, 0, 0);
  return { color, bump, rough };
}

// A small lit 2D render of the marble (for the UI, labels and board decals).
const swatchCache = new Map();
export function marbleSwatch(i, size = 64) {
  const key = i + ':' + size;
  if (swatchCache.has(key)) return swatchCache.get(key);
  const pat = PATTERNS[i];
  const base = hex(pat.color), ink = hex(pat.ink);
  const c = document.createElement('canvas'); c.width = c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const L = norm([-0.45, 0.6, 0.66]);
  const tilt = 0.45, ct = Math.cos(tilt), st = Math.sin(tilt);
  const R = size / 2 - 0.5;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const nx = (x + 0.5 - size / 2) / R, ny = -(y + 0.5 - size / 2) / R;
    const d2 = nx * nx + ny * ny;
    const o = (y * size + x) * 4;
    if (d2 > 1) continue;
    const nz = Math.sqrt(1 - d2);
    // rotate the sphere a little so the pattern looks 3D
    const p = [nx, ny * ct - nz * st, ny * st + nz * ct];
    const lat = Math.asin(p[1]), lon = Math.atan2(p[2], p[0]);
    const k = smooth(-0.03, 0.03, pat.f(p, lat, lon));
    const diff = Math.max(0, nx * L[0] + ny * L[1] + nz * L[2]);
    const h = norm([L[0], L[1], L[2] + 1]);
    const spec = Math.pow(Math.max(0, nx * h[0] + ny * h[1] + nz * h[2]), 60) * 0.9;
    const rim = Math.pow(1 - nz, 3) * 0.25;
    const shade = 0.32 + 0.78 * diff;
    for (let ch = 0; ch < 3; ch++) {
      const col = base[ch] * (1 - k) + ink[ch] * k;
      img.data[o + ch] = Math.min(255, col * shade + 255 * (spec + rim * 0.4));
    }
    const edge = Math.min(1, (1 - Math.sqrt(d2)) * R * 1.5);
    img.data[o + 3] = 255 * edge;
  }
  ctx.putImageData(img, 0, 0);
  swatchCache.set(key, c);
  return c;
}
const swatchURLs = new Map();
export function swatchURL(i, size = 64) {
  const k = i + ':' + size;
  if (!swatchURLs.has(k)) swatchURLs.set(k, marbleSwatch(i, size).toDataURL());
  return swatchURLs.get(k);
}
// Flat repeating tile of the pattern (for bars in charts / inspector)
const tileURLs = new Map();
export function tileURL(i) {
  if (tileURLs.has(i)) return tileURLs.get(i);
  const W = 96, H = 48;
  const pat = PATTERNS[i];
  const base = hex(pat.color), ink = hex(pat.ink);
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const ctx = c.getContext('2d'); const img = ctx.createImageData(W, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const lat = (0.5 - (y + 0.5) / H) * 0.9, lon = ((x + 0.5) / W) * Math.PI - Math.PI / 2;
    const p = [Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon)];
    const k = smooth(-0.02, 0.02, pat.f(p, lat, lon));
    const o = (y * W + x) * 4;
    for (let ch = 0; ch < 3; ch++) img.data[o + ch] = base[ch] * (1 - k) + ink[ch] * k;
    img.data[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const u = c.toDataURL(); tileURLs.set(i, u); return u;
}
function norm(v) { const l = Math.hypot(...v); return v.map((x) => x / l); }
