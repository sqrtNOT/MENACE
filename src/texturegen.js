// Procedural textures. These are NOT run by the game: `npm run bake` draws them once and saves the
// results to src/textures/, which the scene loads as ordinary images. Edit here, then re-bake.
import { PATTERNS, hex, smooth, norm } from './patterns.js';

const TAU = Math.PI * 2;

function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function rand(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

// Wood grain that tiles seamlessly both ways: the table repeats it, and the bowls wrap it all the way
// round. Each grain line is a wave with a whole number of cycles across the width, so it meets itself
// at the left/right edges, and every line is drawn again one height up and down so lines crossing
// the top or bottom edge continue on the other side.
function woodCanvas(base, dark, seed = 1, w = 1024, h = 1024, ringScale = 1) {
  const c = canvas(w, h), ctx = c.getContext('2d'), r = rand(seed);
  ctx.fillStyle = base; ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 260; i++) {
    const y0 = r() * h, amp = 4 + r() * 18 * ringScale, ph = r() * 6;
    const cycles = Math.max(1, Math.round((0.002 + r() * 0.006) * w / Math.PI * 0.75)), k = (cycles * Math.PI * 2) / w;
    ctx.strokeStyle = dark; ctx.globalAlpha = 0.03 + r() * 0.12; ctx.lineWidth = 0.6 + r() * 2.6;
    ctx.beginPath();
    for (const dy of [-h, 0, h]) {
      for (let x = -16; x <= w + 16; x += 8) { // overshoot the edges so line ends never show
        const y = y0 + dy + Math.sin(x * k + ph) * amp + Math.sin(x * k * 3 + ph * 2) * amp * 0.25;
        x === -16 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      }
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  // No per-pixel noise here: it is barely visible, but it is what lossy WebP handles worst (blocky
  // smears at moderate quality, ~4x the file size at high quality).
  return c;
}

function kraftCanvas(base, seed = 3) {
  const w = 256, c = canvas(w, w), ctx = c.getContext('2d'), r = rand(seed);
  ctx.fillStyle = base; ctx.fillRect(0, 0, w, w);
  const img = ctx.getImageData(0, 0, w, w);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (r() - 0.5) * 16 + (r() < 0.01 ? -40 : 0);
    img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n * 0.8;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

// Equirectangular maps for the 3D marbles: colour, bump (height) and roughness.
// Mapping matches THREE.SphereGeometry UVs: u -> phi (longitude), v -> theta from the top pole.
function makeMarbleMaps(i, W = 768, H = 384) {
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
function swatchCanvas(i, size = 64) {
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
  return c;
}

// Every baked texture: name -> [canvas, WebP quality]. Quality 1 is lossless, for the bead bump and
// roughness maps (their edges shape the raised patterns). The rest are lossy: the smooth wood grain
// at 0.95, since lower settings smear it into visible blocks when the camera is close; the kraft
// paper at 0.9 (its noise is its look); the bead colour maps at 0.8 and swatches at 0.9 (both small
// on screen).
export function bakeAll() {
  const out = {
    'wood-table': [woodCanvas('#8a6440', '#3d2814', 11, 1024, 1024, 1.4), 0.95],
    'wood-cabinet': [woodCanvas('#5a3a22', '#21140a', 5, 1024, 1024, 0.8), 0.95],
    'wood-board': [woodCanvas('#3b2a1e', '#120b06', 21, 1024, 1024, 0.6), 0.95],
    'wood-bowl': [woodCanvas('#7b5130', '#2c1a0c', 31, 512, 512, 0.6), 0.95],
    'kraft-sleeve': [kraftCanvas('#b98d55', 3), 0.9],
    'kraft-tray': [kraftCanvas('#e2d6bd', 7), 0.9],
  };
  PATTERNS.forEach((p, i) => {
    const m = makeMarbleMaps(i);
    out[`bead${i}-color`] = [m.color, 0.8];
    out[`bead${i}-bump`] = [m.bump, 1];
    out[`bead${i}-rough`] = [m.rough, 1];
    for (const size of [64, 128]) out[`swatch${i}-${size}`] = [swatchCanvas(i, size), 0.9];
  });
  return out;
}
