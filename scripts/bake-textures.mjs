// Draws the procedural textures in src/texturegen.js once, in headless Chromium, and saves them as
// WebP files in src/textures/. The game loads those files instead of computing them at startup.
//   npm run bake            (uses Playwright's Chromium: `npx playwright-core install chromium`)
//   CHROME=/path/to/chrome npm run bake
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'src'), out = path.join(src, 'textures');
const LOSSY_QUALITY = 0.9;

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const page = await browser.newPage();
page.on('pageerror', (e) => { console.error(e); process.exit(1); });
// serve src/ from a fake origin so the ES modules import each other normally
await page.route('http://bake.local/**', (route) => {
  const p = new URL(route.request().url()).pathname;
  if (p === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta charset="utf-8">' });
  route.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(path.join(src, p)) });
});
await page.goto('http://bake.local/');
const files = await page.evaluate(async (q) => {
  const { bakeAll } = await import('/texturegen.js');
  return Object.entries(bakeAll()).map(([name, [c, kind]]) => [name, c.toDataURL('image/webp', kind === 'lossy' ? q : 1)]);
}, LOSSY_QUALITY);
await browser.close();

fs.mkdirSync(out, { recursive: true });
for (const f of fs.readdirSync(out)) if (f.endsWith('.webp')) fs.rmSync(path.join(out, f));
let total = 0;
for (const [name, url] of files) {
  if (!url.startsWith('data:image/webp')) throw new Error(`${name}: browser could not encode WebP`);
  const buf = Buffer.from(url.split(',')[1], 'base64');
  fs.writeFileSync(path.join(out, `${name}.webp`), buf);
  total += buf.length;
}
console.log(`baked ${files.length} textures, ${(total / 1024).toFixed(0)} KB, into ${path.relative(root, out)}/`);
