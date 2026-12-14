// End-to-end tests for Family Hub. Run: node tests/e2e.mjs
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const URL_ = pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'index.html')).href;
const today = new Date();
const pad = n => String(n).padStart(2, '0');
const key = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

// Fake Claude runtime: an artifact that records publishes and a Google Calendar connector.
const mockClaude = ({ todayKey }) => {
  window.__pub = []; window.__calls = [];
  const events = [{ id: 'e1', summary: 'Soccer practice', start: { dateTime: `${todayKey}T16:00:00` }, end: { dateTime: `${todayKey}T17:00:00` },
    description: 'Who: Ivaan\n\nBring water', location: 'Park', htmlLink: 'https://calendar.google.com/x' }];
  const mcp = {
    callTool: async (srv, tool, input) => {
      window.__calls.push({ tool, input });
      if (tool === 'list_calendars') return { payload: { calendars: [{ id: 'primary', summary: 'Me' }, { id: 'fam', summary: 'Family' }] } };
      if (tool === 'create_event') { events.push({ id: 'n' + events.length, summary: input.summary, start: { dateTime: input.startTime }, end: { dateTime: input.endTime }, description: input.description }); return { payload: {} }; }
      return { payload: {} };
    },
    watchTool: (srv, tool, input, cb) => { const t = setTimeout(() => cb({ type: 'data', result: { payload: { events: [...events] }, cache: { storedAt: Date.now() } } }), 10); return () => clearTimeout(t); },
    invalidate: async () => {}
  };
  window.claude = { use: async n => n === 'artifact' ? { publish: async h => { window.__pub.push(h); } } : n === 'mcp' ? mcp : null };
};

const browser = await chromium.launch();
let failed = 0;
async function test(name, fn, { claude = false } = {}) {
  const ctx = await browser.newContext();
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  if (claude) await page.addInitScript(mockClaude, { todayKey: key(today) });
  try {
    await page.goto(URL_);
    await fn(page);
    assert.deepEqual(errors, [], 'page errors');
    console.log('✓', name);
  } catch (e) { failed++; console.log('✗', name, '\n ', e.message); }
  await ctx.close();
}

await test('standalone: week view renders with family chips and offline notice', async p => {
  await p.locator('.week .day').first().waitFor();
  assert.equal(await p.locator('.week .day').count(), 7);
  assert.equal(await p.locator('#chips .chip').count(), 4);
  assert.match(await p.locator('.status').innerText(), /Calendar not connected/);
  assert.equal(await p.locator('.day.today').count(), 1);
});

await test('standalone: to-do add, complete, persist across reload', async p => {
  await p.click('nav.tabs [data-v=todos]');
  await p.fill('#tf [name=text]', 'Buy milk');
  await p.click('#tf button');
  await p.locator('.list li', { hasText: 'Buy milk' }).waitFor();
  await p.locator('.list li', { hasText: 'Buy milk' }).locator('input[type=checkbox]').check();
  await p.reload();
  const li = p.locator('.list li', { hasText: 'Buy milk' });
  await li.waitFor();
  assert.match(await li.getAttribute('class'), /done/);
  await p.click('[data-clear]');
  assert.equal(await p.locator('.list li', { hasText: 'Buy milk' }).count(), 0);
});

await test('standalone: member chip hides their to-dos', async p => {
  await p.click('nav.tabs [data-v=todos]');
  assert.equal(await p.locator('.list li', { hasText: 'Clean hamster cage' }).count(), 1);
  await p.click('#chips [data-m=m4]');
  assert.equal(await p.locator('.list li', { hasText: 'Clean hamster cage' }).count(), 0);
});

await test('standalone: month view navigates and opens a day', async p => {
  await p.click('nav.tabs [data-v=month]');
  assert.equal(await p.locator('.month [data-day]').count(), 42);
  const title = await p.locator('.bar h2').innerText();
  await p.click('[data-mnav="1"]');
  assert.notEqual(await p.locator('.bar h2').innerText(), title);
  await p.click('[data-nav="0"]');
  await p.click(`.month [data-day="${key(today)}"]`);
  assert.equal(await p.locator('nav.tabs [data-v=day]').getAttribute('aria-current'), 'page');
  assert.equal(await p.locator('#sub').innerText(), 'Today');
});

await test('chores: done → parent approve → stars; reward redeem', async p => {
  await p.click('nav.tabs [data-v=chores]');
  const row = p.locator('.chore', { hasText: 'Set the dinner table' });
  await row.locator('[data-cdone]').click();
  await row.locator('.wait').waitFor();
  await row.locator('[data-capp]').click();
  await row.locator('.pts', { hasText: '+3 stars' }).waitFor();
  assert.match(await p.locator('.kid[data-k=m3] .stars').innerText(), /3/);
  // bonus stars to afford a reward
  await p.locator('summary').click();
  await p.selectOption('#bf [name=who]', 'm3');
  await p.fill('#bf [name=pts]', '20');
  await p.fill('#bf [name=text]', 'Helped grandma');
  await p.click('#bf button');
  await p.locator('.kid[data-k=m3] .stars', { hasText: '23' }).waitFor();
  await p.locator('[data-redeem=r1][data-kid=m3]').click();
  await p.locator('.kid[data-k=m3] .stars', { hasText: '8' }).waitFor();
  assert.equal(await p.locator('[data-redeem=r2][data-kid=m3]').isDisabled(), true);
});

await test('chores: parent PIN gates approvals', async p => {
  await p.click('nav.tabs [data-v=chores]');
  await p.locator('summary').click();
  await p.fill('#pf [name=pin]', '1234');
  await p.click('#pf button');
  await p.locator('#toast', { hasText: 'PIN saved' }).waitFor();
  await p.reload(); // new session: locked again
  await p.click('nav.tabs [data-v=chores]');
  const row = p.locator('.chore', { hasText: 'Feed the hamster' });
  await row.locator('[data-cdone]').click();
  await row.locator('[data-capp]').click();
  await p.locator('#pinDlg[open]').waitFor();
  await p.fill('#pinF [name=pin]', '0000');
  await p.click('#pinF button.pri');
  await p.locator('#pinMsg', { hasText: 'doesn’t match' }).waitFor();
  await p.fill('#pinF [name=pin]', '1234');
  await p.click('#pinF button.pri');
  await row.locator('.pts', { hasText: '+3 stars' }).waitFor();
});

await test('fun zone: countdowns, buddy, memory match wins a sticker', async p => {
  await p.click('nav.tabs [data-v=fun]');
  assert.match(await p.locator('.cd').first().innerText(), /Ivaan’s concert/);
  assert.match(await p.locator('.buddyp').innerText(), /Mystery egg/);
  const d = key(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 3));
  await p.fill('#cdf [name=text]', 'Grandma visits');
  await p.fill('#cdf [name=date]', d);
  await p.click('#cdf button');
  await p.locator('.cd', { hasText: '3 sleeps' }).filter({ hasText: 'Grandma visits' }).waitFor();
  await p.click('[data-player=m4]');
  await p.click('[data-game=mm]');
  const seen = {};
  const flip = async i => { await p.click(`[data-mm="${i}"]`); return p.locator(`[data-mm="${i}"]`).getAttribute('aria-label'); };
  const done = new Set();
  for (let i = 0; i < 12; i++) {
    if (done.has(i)) continue;
    const e = await flip(i);
    const j = Object.keys(seen).map(Number).find(k => seen[k] === e && !done.has(k) && k !== i);
    if (j !== undefined) { await flip(j); done.add(i); done.add(j); continue; }
    seen[i] = e;
    const k = [...Array(12).keys()].find(x => x > i && seen[x] === undefined && !done.has(x));
    const e2 = await flip(k);
    if (e2 === e) { done.add(i); done.add(k); } else { seen[k] = e2; await p.locator('.mm .card.up:not(.got)').first().waitFor({ state: 'detached' }); }
  }
  await p.locator('.win', { hasText: 'New sticker' }).waitFor();
  assert.equal(await p.locator('.book .stk:not(.off)').count(), 1);
  await p.reload();
  await p.click('[data-player=m4]');
  assert.equal(await p.locator('.book .stk:not(.off)').count(), 1, 'sticker persisted');
  await p.click('nav.tabs [data-v=chores]');
  assert.equal(await p.locator('.kid[data-k=m4] .buddy').innerText(), '🥚');
});

await test('fun zone: day detective plays five riddles', async p => {
  await p.click('nav.tabs [data-v=fun]');
  await p.click('[data-game=dd]');
  for (let i = 0; i < 5; i++) {
    await p.click('[data-dd="0"]');
    await p.locator('.opts .right').waitFor();
    await p.click('[data-ddnext]');
  }
  await p.locator('.win', { hasText: /solved \d of 5/ }).waitFor();
  const stars = await p.evaluate(() => JSON.parse(localStorage.getItem('famhub3') || '{"log":[]}').log.length);
  assert.equal(stars, 0, 'games never give stars');
});

await test('routine: typical day is pre-filled, add and remove persist', async p => {
  await p.click('nav.tabs [data-v=routine]');
  await p.locator('.rt li').first().waitFor();
  assert.equal(await p.locator('.rt li').count(), 12);
  const first = await p.locator('.rt li').first().innerText();
  assert.match(first, /6:00 am/); assert.match(first, /wake up/i);
  assert.match(await p.locator('.rt li').filter({ has: p.locator('b', { hasText: /^School$/ }) }).innerText(), /9:30 am – 1:30 pm[\s\S]*Kids/);
  assert.match(await p.locator('.rt li', { hasText: 'Yoga' }).innerText(), /Dad/);
  await p.fill('#rtf [name=start]', '15:00'); await p.fill('#rtf [name=end]', '16:00');
  await p.fill('#rtf [name=text]', 'Homework'); await p.selectOption('#rtf [name=who]', 'kids');
  await p.click('#rtf button');
  await p.locator('.rt li', { hasText: 'Homework' }).waitFor();
  const texts = await p.locator('.rt li b').allInnerTexts();
  assert.ok(texts.findIndex(x => x.includes('Homework')) > texts.findIndex(x => x.includes('Afternoon snack')));
  await p.click('.rt li:has-text("Yoga") .x');
  await p.reload(); await p.locator('.rt li').first().waitFor();
  assert.equal(await p.locator('.rt li', { hasText: 'Homework' }).count(), 1);
  assert.equal(await p.locator('.rt li', { hasText: 'Yoga' }).count(), 0);
  await p.click('#chips [data-m=m3]'); await p.click('#chips [data-m=m4]');
  assert.equal(await p.locator('.rt li', { hasText: 'Homework' }).count(), 0, 'kids-only block hides with kid chips');
});

await test('claude: shows Google events with member tags and picks Family calendar', async p => {
  const ev = p.locator('.week .ev', { hasText: 'Soccer practice' });
  await ev.waitFor();
  assert.equal(await ev.locator('.dot[title=Ivaan]').count(), 1);
  assert.match(await p.locator('.status').innerText(), /Synced with Family/);
  await ev.click();
  assert.equal(await p.locator('#evf [name=notes]').inputValue(), 'Bring water');
  assert.equal(await p.locator('#dWho input[value=m3]').isChecked(), true);
}, { claude: true });

await test('claude: add activity writes to Google with Who line', async p => {
  await p.locator('.week .ev').first().waitFor();
  await p.click('[data-new]');
  await p.fill('#evf [name=title]', 'Piano lesson');
  await p.fill('#evf [name=date]', key(today));
  await p.fill('#evf [name=start]', '18:00');
  await p.check('#dWho input[value=m4]');
  await p.click('#dSave');
  await p.locator('.week .ev', { hasText: 'Piano lesson' }).waitFor();
  const call = (await p.evaluate(() => window.__calls)).find(c => c.tool === 'create_event');
  assert.equal(call.input.calendarId, 'fam');
  assert.equal(call.input.description, 'Who: Inara');
  assert.equal(call.input.endTime, `${key(today)}T19:00:00`);
}, { claude: true });

await test('claude: saving republishes page with new state', async p => {
  await p.click('nav.tabs [data-v=todos]');
  await p.fill('#tf [name=text]', 'Return library books');
  await p.click('#tf button');
  await p.waitForFunction(() => window.__pub.length > 0, null, { timeout: 3000 });
  const html = await p.evaluate(() => window.__pub.at(-1));
  assert.match(html, /^<!DOCTYPE html>/);
  assert.match(html, /Return library books/);
  assert.ok(!html.includes('window.__pub'), 'no injected scripts');
}, { claude: true });

// Installable app: serve the folder over http, check manifest + service worker, then reload offline.
{
  const http = await import('node:http'); const fs = await import('node:fs');
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml' };
  const server = http.createServer((req, res) => {
    const f = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/\/$/, '/index.html'));
    if (!f.startsWith(root) || !fs.existsSync(f)) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(fs.readFileSync(f));
  }).listen(0);
  const base = `http://localhost:${server.address().port}/`;
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  try {
    await page.goto(base);
    const man = await page.evaluate(async () => (await fetch(document.querySelector('link[rel=manifest]').href)).json());
    assert.equal(man.display, 'standalone');
    for (const i of man.icons) assert.equal((await page.request.get(new URL(i.src, base).href)).status(), 200, i.src);
    assert.equal((await page.request.get(base + 'icons/apple-touch-icon.png')).status(), 200);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload(); // now controlled by the service worker
    await page.locator('.week .day').first().waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll on phone');
    await ctx.setOffline(true);
    await page.reload();
    await page.locator('.week .day').first().waitFor();
    assert.equal(await page.locator('#chips .chip').count(), 4);
    assert.deepEqual(errors, [], 'page errors');
    console.log('✓ app: installable manifest, phone layout, opens offline');
  } catch (e) { failed++; console.log('✗ app: installable manifest, phone layout, opens offline', '\n ', e.message); }
  await ctx.close(); server.close();
}

await browser.close();
console.log(failed ? `\n${failed} failed` : '\nAll passed');
process.exit(failed ? 1 : 0);
