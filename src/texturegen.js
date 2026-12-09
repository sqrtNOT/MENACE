// Procedural textures. These are NOT run by the game: `npm run bake` draws them once and saves the
// results to src/textures/, which the scene loads as ordinary images. Edit here, then re-bake.
import { PATTERNS, makeMarbleMaps } from './patterns.js';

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
  const img = ctx.getImageData(0, 0, w, h);
  for (let i = 0; i < img.data.length; i += 4) { const n = (r() - 0.5) * 10; img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n; }
  ctx.putImageData(img, 0, 0);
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

// Every baked texture: name -> canvas, and whether it can be stored lossy (noisy colour maps) or
// must stay lossless (bead bump and roughness maps, whose edges drive the raised patterns).
export function bakeAll() {
  const out = {
    'wood-table': [woodCanvas('#8a6440', '#3d2814', 11, 1024, 1024, 1.4), 'lossy'],
    'wood-cabinet': [woodCanvas('#5a3a22', '#21140a', 5, 1024, 1024, 0.8), 'lossy'],
    'wood-board': [woodCanvas('#3b2a1e', '#120b06', 21, 1024, 1024, 0.6), 'lossy'],
    'wood-bowl': [woodCanvas('#7b5130', '#2c1a0c', 31, 512, 512, 0.6), 'lossy'],
    'kraft-sleeve': [kraftCanvas('#b98d55', 3), 'lossy'],
    'kraft-tray': [kraftCanvas('#e2d6bd', 7), 'lossy'],
  };
  PATTERNS.forEach((p, i) => {
    const m = makeMarbleMaps(i);
    for (const k of ['color', 'bump', 'rough']) out[`bead${i}-${k}`] = [m[k], k === 'color' ? 'lossy' : 'lossless'];
  });
  return out;
}
