// 2D drawings of boards: canvas (for 3D labels) and SVG (for the HTML UI).
import { marbleSwatch, swatchURL } from './swatches.js';

export const INK = '#2a2118';

// Draw a 3x3 position. opts.beads: array of squares to mark with that square's marble swatch.
export function drawBoard(ctx, x, y, size, board, opts = {}) {
  const c = size / 3, lw = Math.max(1, size * 0.035);
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = opts.ink || INK;
  ctx.lineCap = 'round';
  ctx.lineWidth = lw;
  ctx.beginPath();
  for (let i = 1; i < 3; i++) {
    ctx.moveTo(c * i, c * 0.12); ctx.lineTo(c * i, size - c * 0.12);
    ctx.moveTo(c * 0.12, c * i); ctx.lineTo(size - c * 0.12, c * i);
  }
  ctx.stroke();
  for (let s = 0; s < 9; s++) {
    const cx = (s % 3) * c + c / 2, cy = Math.floor(s / 3) * c + c / 2, r = c * 0.3;
    if (board[s] === 1) {
      ctx.lineWidth = lw * 1.5;
      ctx.beginPath();
      ctx.moveTo(cx - r, cy - r); ctx.lineTo(cx + r, cy + r);
      ctx.moveTo(cx + r, cy - r); ctx.lineTo(cx - r, cy + r);
      ctx.stroke();
    } else if (board[s] === 2) {
      ctx.lineWidth = lw * 1.5;
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
    } else if (opts.beads && opts.beads.includes(s)) {
      const sw = marbleSwatch(s, 64);
      const d = c * 0.62;
      ctx.drawImage(sw, cx - d / 2, cy - d / 2, d, d);
    }
  }
  ctx.restore();
}

// SVG version for the HTML UI.
export function boardSVG(board, opts = {}) {
  const size = opts.size || 90;
  const c = size / 3, lw = Math.max(1.5, size * 0.03);
  const ink = opts.ink || 'currentColor';
  let s = `<svg class="board-svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" aria-hidden="true">`;
  for (let i = 1; i < 3; i++) {
    s += `<line x1="${c * i}" y1="${c * 0.1}" x2="${c * i}" y2="${size - c * 0.1}" stroke="${ink}" stroke-width="${lw}" stroke-linecap="round" opacity=".55"/>`;
    s += `<line x1="${c * 0.1}" y1="${c * i}" x2="${size - c * 0.1}" y2="${c * i}" stroke="${ink}" stroke-width="${lw}" stroke-linecap="round" opacity=".55"/>`;
  }
  for (let q = 0; q < 9; q++) {
    const cx = (q % 3) * c + c / 2, cy = Math.floor(q / 3) * c + c / 2, r = c * 0.28;
    if (opts.highlight === q) s += `<rect x="${(q % 3) * c + 2}" y="${Math.floor(q / 3) * c + 2}" width="${c - 4}" height="${c - 4}" rx="${c * 0.18}" fill="none" stroke="var(--accent)" stroke-width="${lw * 1.4}"/>`;
    if (board[q] === 1) s += `<path d="M${cx - r} ${cy - r}L${cx + r} ${cy + r}M${cx + r} ${cy - r}L${cx - r} ${cy + r}" stroke="${ink}" stroke-width="${lw * 1.6}" stroke-linecap="round"/>`;
    else if (board[q] === 2) s += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${ink}" stroke-width="${lw * 1.6}"/>`;
    else if (opts.beads && opts.beads[q] != null) {
      const p = opts.beads[q], d = c * 0.66;
      s += `<image href="${swatchURL(p, 64)}" x="${cx - d / 2}" y="${cy - d / 2}" width="${d}" height="${d}"/>`;
    }
  }
  return s + '</svg>';
}
