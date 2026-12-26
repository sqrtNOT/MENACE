// Browser smoke test: load the app, play one whole game with the keyboard only, then download the
// machine and load save files back in. Fails on any console error.
//   npm run smoke            (uses Google Chrome, or the browser in $CHROME)
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const server = await createServer({ server: { port: 0, host: '127.0.0.1' }, logLevel: 'error' });
await server.listen();
const url = server.resolvedUrls.local[0];
const browser = await chromium.launch({
  ...(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome' }),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'], // software WebGL: no GPU needed
});
const errors = [];
const step = (s) => console.log('·', s);
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => localStorage.setItem('menace-prefs-v1', JSON.stringify({ speed: 6, follow: true, odds: true })));
  page.setDefaultTimeout(120_000);

  await page.goto(url);
  await page.waitForSelector('#loading.done', { state: 'attached' });
  step('loaded');

  // notice MENACE's chances appearing on the panel board while it decides
  await page.evaluate(() => {
    window.__sawOdds = false;
    new MutationObserver(() => { if (document.querySelector('#pad .sq.odds')) window.__sawOdds = true; })
      .observe(document.querySelector('#pad'), { subtree: true, attributes: true, attributeFilter: ['class'] });
  });

  await page.focus('#btn-new');
  await page.keyboard.press('Enter');
  let turns = 0;
  for (;;) {
    const handle = await page.waitForFunction(() => {
      if (document.querySelector('#pad.live')) return 'turn';
      return /play again/.test(document.querySelector('#status-text').textContent) && 'over';
    });
    if ((await handle.jsonValue()) === 'over') break;
    // a keyboard user gets the arrow-key highlight on an empty square straight away
    const cursorAt = () => page.evaluate(() => [...document.querySelectorAll('#pad .sq')].findIndex((b) => b.classList.contains('cursor')));
    let sq = await cursorAt();
    assert.ok(sq >= 0 && (await page.evaluate((sq) => document.querySelectorAll('#pad .sq')[sq].classList.contains('can'), sq)), 'highlight on an empty square');
    if (turns === 0) {
      // arrow keys: Right moves one column (wrapping), Down one row
      await page.keyboard.press('ArrowRight');
      assert.equal(await cursorAt(), Math.floor(sq / 3) * 3 + ((sq % 3) + 1) % 3);
      await page.keyboard.press('ArrowDown');
      sq = await cursorAt();
      while (!(await page.evaluate((sq) => document.querySelectorAll('#pad .sq')[sq].classList.contains('can'), sq))) {
        await page.keyboard.press('ArrowRight'); sq = await cursorAt();
      }
      // Space plays it, even with focus still on the New game button
      await page.keyboard.press(' ');
    } else {
      // number keys are laid out like a keypad: 7 8 9 is the top row, 1 2 3 the bottom
      sq = await page.evaluate(() => [...document.querySelectorAll('#pad .sq')].findLastIndex((b) => b.classList.contains('can')));
      await page.keyboard.press(String([7, 8, 9, 4, 5, 6, 1, 2, 3][sq]));
    }
    await page.waitForFunction((sq) => document.querySelectorAll('#pad .sq')[sq].classList.contains('o'), sq);
    turns++;
  }
  const save = JSON.parse(await page.evaluate(() => localStorage.getItem('menace-save-v1')));
  assert.equal(save.history.length, 1, 'the game is recorded');
  assert.ok(await page.evaluate(() => window.__sawOdds), "MENACE's chances were shown");
  step(`played a game with the keyboard (${turns} moves for O, result ${save.history})`);

  // download the machine
  await page.click('#btn-settings');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#btn-export')]);
  const file = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
  assert.match(download.suggestedFilename(), /^menace-1-games?\.json$/);
  assert.equal(file.history, save.history);
  step('downloaded ' + download.suggestedFilename());

  // a file that isn't a save is refused
  await page.setInputFiles('#file-import', { name: 'notes.json', mimeType: 'application/json', buffer: Buffer.from('{"hello":1}') });
  await page.waitForFunction(() => /isn't a MENACE save/.test(document.querySelector('#io-note').textContent));
  // a real save asks for a second click, then replaces the machine
  file.history = 'DDDDD';
  await page.setInputFiles('#file-import', { name: 'five.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
  await page.waitForFunction(() => /played 5 games/.test(document.querySelector('#io-note').textContent));
  await page.click('#btn-import');
  await page.waitForFunction(() => /Loaded a MENACE that has played 5 games\. Every box/.test(document.querySelector('#caption').textContent));
  const loaded = JSON.parse(await page.evaluate(() => localStorage.getItem('menace-save-v1')));
  assert.equal(loaded.history, 'DDDDD');
  step('refused a bad file, loaded a good one');

  assert.deepEqual(errors, [], 'no console errors');
  console.log('ok');
} finally {
  await browser.close();
  await server.close();
}
