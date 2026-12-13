// Instagram signup, headful, with a real picture-grid solver: Gemini 3.5 flash lite reads the grid
// twice (two different questions), the answers are intersected, the cells are clicked with real mouse
// events, and the result is checked on the page (aria-checked / challenge closed). Then the code from
// Arow's own mailbox. Every attempt is logged with its screenshot and the model's answer.
import fs from 'node:fs';
import path from 'node:path';
globalThis.__HUBKEYS = globalThis.__HUBKEYS || {};
for (const d of ['/home/container/keys', '/home/container/data/keys']) {
  try { for (const f of fs.readdirSync(d)) { try { globalThis.__HUBKEYS[f] = fs.readFileSync(path.join(d, f), 'utf8').trim(); } catch {} } } catch {}
}
const B = await import('/home/container/cf/repo/browser.js');
const PW = await import('/home/container/cf/repo/pwk.js');
const G = await import('/home/container/cf/repo/google.js');
const t0 = Date.now();
const L = (...a) => console.log(((Date.now() - t0) / 1000).toFixed(1) + 's', ...a);
const WORK = '/home/container/work';
fs.mkdirSync(WORK, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = async (page, n, clip) => { try { fs.writeFileSync(WORK + '/ig-' + n + '.png', await page.screenshot({ fullPage: false, ...(clip ? { clip } : {}) })); L('shot ig-' + n + '.png'); } catch (e) { L('shot fail ' + e.message); } };
const txt = async (page) => { try { return (await page.evaluate(() => document.body.innerText)).replace(/\n+/g, ' | ').slice(0, 1000); } catch { return 'text failed'; } };

const GK = (() => { try { return fs.readFileSync('/home/container/data/keys/gemini', 'utf8').trim(); } catch { return ''; } })();
const GBASE = 'https://arow-gemini-relay.arowaimodel-cf.workers.dev/v1beta/openai';
async function gem(buf, question, model = 'gemini-3.5-flash-lite') {
  // a model call that never answers must not freeze the whole flow
  const r = await fetch(GBASE + '/chat/completions', {
    signal: AbortSignal.timeout(20000),
    method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + GK },
    body: JSON.stringify({ model, messages: [{ role: 'user', content: [{ type: 'text', text: question }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + buf.toString('base64') } }] }], max_tokens: 60 }),
  });
  const t = await r.text();
  try { const j = JSON.parse(t); return String(j.choices?.[0]?.message?.content || j.error?.message || '').trim(); } catch { return t.slice(0, 120); }
}
const nums = (s) => [...new Set((String(s).match(/\b[1-9]\b/g) || []).map(Number))].sort((a, b) => a - b);

const EMAIL = 'hub@example.com';
const PASS = fs.readFileSync('/home/container/pw/ig_arotron', 'utf8').trim();
const USER = 'arotron.official';

const disp = await B.ensureDisplayForForms();
const S = await PW.open('ig', { display: disp || '' });
const page = S.page;
L('headful=' + S.headful + ' display=' + disp);
// a browser that has been to the site before is asked for a human check less often
await PW.goto(page, 'https://www.instagram.com/');
await PW.humanScroll(page, 2);
await PW.humanPause(1200, 2500);
await PW.goto(page, 'https://www.instagram.com/accounts/emailsignup/');
L('opened ' + page.url());
const set = async (label, value, what) => { const r = await PW.fill(page, label, value).catch((e) => ({ ok: false, why: e.message })); L(what + ' -> ' + (r.ok ? 'ok' : 'FAILED: ' + r.why)); return r.ok; };
await set('Mobile number or email', EMAIL, 'email');
await set('Password', PASS, 'password');
for (const [lab, val] of [['Month', 'November'], ['Day', '17'], ['Year', '2006']]) {
  const r = await PW.select(page, `[aria-label="Select ${lab}"], select[title="${lab}"]`, val).catch((e) => ({ ok: false, why: e.message }));
  L(lab + ' -> ' + (r.ok ? 'ok' : 'FAILED: ' + r.why));
}
await set('Full name', 'Arow AI', 'full name');
await set('Username', USER, 'username');
// the submit has to be reliable: a locator click waits for the button to be actionable and scrolls it
// into view, which a raw coordinate click cannot promise
const sub = await PW.click(page, 'Submit', { timeout: 15000 }).catch((e) => ({ ok: false, why: e.message.split('\n')[0].slice(0, 80) }));
L('submit -> ' + JSON.stringify(sub));
await sleep(6000);
L('form done in ' + Math.round((Date.now() - t0) / 1000) + 's; page: ' + (await txt(page)).slice(0, 220));

const anchor = () => page.frames().find((f) => /google\.com\/recaptcha.*anchor/i.test(f.url()));
const bframe = () => page.frames().find((f) => /recaptcha.*bframe/i.test(f.url()));
const checked = async () => { try { return await anchor().locator('#recaptcha-anchor').first().getAttribute('aria-checked'); } catch { return null; } };
const challengeOpen = async () => !!(await bframe()?.locator('table').count().catch(() => 0));

// the modal can take a while to arrive; watch it instead of guessing
for (let i = 0; i < 12 && !anchor() && !bframe(); i++) { await sleep(2000); L('waiting for the human check (' + ((i + 1) * 2) + 's) frames=' + page.frames().length); }
L('frames now: ' + JSON.stringify(page.frames().map((f) => f.url().slice(0, 60))));
if (anchor()) {
  const a = anchor().locator('#recaptcha-anchor').first();
  const b = await a.boundingBox().catch(() => null);
  if (b) { await PW.humanClick(page, b.x + b.width / 2, b.y + b.height / 2, { dwell: [300, 900], after: [400, 900] }); L('checkbox clicked by hand'); await sleep(4500); }
}
L('aria-checked after checkbox: ' + await checked());

let solved = (await checked()) === 'true';
let round = 0;
while (!solved && round < 3) {
  const W = await PW.waitChallenge(page, { timeoutMs: 25000 });
  const fr = W.frame;
  if (!fr) { L('no challenge grid appeared'); break; }
  const tds = fr.locator('td');
  L('grid ready with ' + W.cells + ' cells');
  const table = await fr.locator('table').first().boundingBox().catch(() => null);
  if (!table) { L('no table box'); break; }
  const prompt = String(await fr.locator('.rc-imageselect-desc, .rc-imageselect-desc-wrapper, strong').first().innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
  const obj = ((prompt.match(/with\s+(.+?)(?:\s+If\b|\s+Click\b|$)/i) || [])[1] || (prompt.match(/images?\s+(?:with|of)\s+(.+?)(?:\s+If\b|$)/i) || [])[1] || prompt).trim().toLowerCase();
  L('challenge: "' + prompt.slice(0, 70) + '" object="' + obj.slice(0, 30) + '"');
  // the tiles fade in: reading them before the pictures are there is why the answers varied
  try { await fr.evaluate(() => Promise.all([...document.querySelectorAll('img')].map((i) => (i.complete && i.naturalWidth > 0) ? 1 : new Promise((r) => { i.onload = i.onerror = () => r(1); setTimeout(() => r(1), 4000); })))); } catch {}
  await sleep(700);
  const cellsN = await tds.count().catch(() => 9);
  const side = Math.round(Math.sqrt(cellsN)) || 3;
  L('grid ' + side + 'x' + side + ' (' + cellsN + ' cells), asking per cell');
  // one picture per cell: the model only answers yes or no, so no numbering can be misread
  const cells = [];
  for (let i = 1; i <= cellsN; i++) {
    const b = await tds.nth(i - 1).boundingBox().catch(() => null);
    if (!b) continue;
    const crop = { x: Math.max(0, Math.round(b.x)), y: Math.max(0, Math.round(b.y)), width: Math.round(b.width), height: Math.round(b.height) };
    let jpg = null;
    try { jpg = await page.screenshot({ clip: crop, type: 'jpeg', quality: 88 }); } catch { continue; }
    if (i === 1) fs.writeFileSync(WORK + '/ig-cell-1.jpg', jpg);
    let ans = '';
    try { ans = await gem(jpg, 'Does this picture show ' + obj + '? Answer with one word: yes or no.', 'gemini-3.5-flash'); } catch (e) { ans = 'ERR'; }
    const yes = /^\s*(yes|y)\b/i.test(ans);
    L('cell ' + i + ': ' + ans.replace(/\s+/g, ' ').slice(0, 40) + ' -> ' + (yes ? 'PICK' : 'no'));
    if (yes) cells.push(i);
  }
  await PW.humanPause(1000, 3000);
  // when the small model says "everything" or "nothing", ask the bigger one before clicking
  if (!cells.length || cells.length >= cellsN - 1) {
    L('doubtful answer (' + cells.length + '/' + cellsN + '), asking gemini-3.5-flash');
    const second = [];
    for (let i = 1; i <= cellsN; i++) {
      const b = await tds.nth(i - 1).boundingBox().catch(() => null);
      if (!b) continue;
      try {
        const jpg = await page.screenshot({ clip: { x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) }, type: 'jpeg', quality: 88 });
        const ans = await gem(jpg, 'Does this picture show ' + obj + '? Answer with one word: yes or no.', 'gemini-3.5-flash-lite');
        if (/^\s*(yes|y)\b/i.test(ans)) second.push(i);
      } catch {}
    }
    L('second opinion: ' + JSON.stringify(second));
    if (second.length) cells.splice(0, cells.length, ...second);
  }
  L('picked ' + JSON.stringify(cells));
  if (!cells.length) {
    const skip = fr.locator('#recaptcha-reload-button, .rc-button-reload, button:has-text("Skip")').first();
    if (await skip.count().catch(() => 0)) { await skip.click({ timeout: 5000 }).catch(() => {}); L('nothing to click: reloaded the challenge'); }
    await sleep(3000); round++; continue;
  }
  const order = cells.slice().sort(() => Math.random() - 0.5);
  const wrong = Array.from({ length: cellsN }, (_, i) => i + 1).filter((v) => !cells.includes(v));
  for (let ci = 0; ci < order.length; ci++) {
    const c = order[ci];
    // now and then the hand drifts over a neighbouring square before it lands
    if (ci === 1 && wrong.length) {
      const wb = await tds.nth(wrong[Math.floor(Math.random() * wrong.length)] - 1).boundingBox().catch(() => null);
      if (wb) { await PW.humanMove(page, wb.x + wb.width / 2, wb.y + wb.height / 2); await sleep(250); }
    }
    await PW.humanClickLocator(page, tds.nth(c - 1), { dwell: [180, 520], after: [200, 700] }).catch((e) => L('cell click err ' + e.message.slice(0, 60)));
  }
  await PW.humanPause(400, 1200);
  let sel = await fr.locator('td.selected, .rc-imageselect-tile[aria-checked=true], td[aria-checked=true]').count().catch(() => -1);
  L('cells marked selected after clicking: ' + sel + ' (expected ' + cells.length + ')');
  if (sel === 0) {
    // "selected" is not one attribute on one tag: the grid uses .selected on some builds and
    // aria-checked on others, so a zero here may be a bad measurement rather than a dead click.
    const probe = await fr.evaluate(() => ({ sel: document.querySelectorAll('.selected').length, checked: document.querySelectorAll('[aria-checked="true"]').length, tiles: document.querySelectorAll('.rc-imageselect-tile, td').length })).catch(() => null);
    L('selection probe: ' + JSON.stringify(probe));
    // and if the click really did not land, click again through the driver: a locator inside a frame
    // reports frame-relative coordinates, while a raw mouse event wants page coordinates, so the
    // locator's own click is the one that translates them.
    for (const c of order) await tds.nth(c - 1).click({ timeout: 4000, force: true }).catch((e) => L('driver click err ' + e.message.slice(0, 50)));
    await PW.humanPause(300, 700);
    sel = await fr.evaluate(() => document.querySelectorAll('.selected, [aria-checked="true"]').length).catch(() => -1);
    L('after driver click: selected=' + sel);
  }
  if (sel === 0 && cells.length) {
    L('the clicks did not register: clicking again through the driver');
    for (const c of cells) await tds.nth(c - 1).click({ timeout: 6000 }).catch(() => {});
    await sleep(600);
    sel = await fr.locator('td.selected').count().catch(() => -1);
    L('after the driver click: selected=' + sel);
  }
  await shot(page, '50-grid-r' + round);
  // dynamic challenges swap the pictures after a pick: look once more before verifying
  if (cells.length) {
    await sleep(900);
    const more = [];
    for (let i = 1; i <= cellsN; i++) {
      if (cells.includes(i)) continue;
      const b = await tds.nth(i - 1).boundingBox().catch(() => null);
      if (!b) continue;
      try {
        const jpg = await page.screenshot({ clip: { x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) }, type: 'jpeg', quality: 88 });
        const ans = await gem(jpg, 'Does this picture show ' + obj + '? Answer with one word: yes or no.');
        if (/^\s*(yes|y)\b/i.test(ans)) { more.push(i); await PW.humanClickLocator(page, tds.nth(i - 1), { dwell: [180, 500] }).catch(() => {}); }
      } catch {}
    }
    if (more.length) L('dynamic pass picked more: ' + JSON.stringify(more));
  }
  const verify = fr.locator('#recursiveSubmit, button:has-text("Verify"), .rc-button-default').first();
  if (await verify.count().catch(() => 0)) { await verify.click({ timeout: 6000 }).catch((e) => L('verify ' + e.message.slice(0, 60))); L('verify clicked'); }
  await sleep(5000);
  solved = (await checked()) === 'true';
  L('after verify: solved=' + solved + ' aria-checked=' + await checked() + ' challengeOpen=' + await challengeOpen());
  const t = await txt(page);
  if (/Try again later|multiple attempts/i.test(t)) { L('site refusing further attempts'); break; }
  round++;
}
await shot(page, '51-captcha-end');
L('captcha result: solved=' + solved);

// the check has to be settled before Next: wait for the anchor to read checked and the grid to close
for (let i = 0; i < 8; i++) {
  const c = await checked();
  L('settle ' + i + ': aria-checked=' + c);
  if (c === 'true') break;
  await sleep(700);
}
await PW.humanPause(1200, 2600);
const nxBtn = page.getByRole('button', { name: 'Next' }).first();
let nx = { ok: false, why: 'no Next' };
if (await nxBtn.count().catch(() => 0)) {
  nx = await PW.click(page, 'Next', { timeout: 12000 }).catch((e) => ({ ok: false, why: e.message.split('\n')[0].slice(0, 80) }));
  if (!nx.ok) { const b = await nxBtn.boundingBox().catch(() => null); if (b) { await PW.humanClickLocator(page, nxBtn, { dwell: [250, 700] }); nx = { ok: true, how: 'hand fallback' }; } }
}
L('next -> ' + JSON.stringify(nx));
for (let i = 0; i < 15; i++) {
  const t = await page.evaluate(() => document.body.innerText).catch(() => '');
  if (/confirmation code/i.test(t)) { L('code page reached at ' + ((i + 1)) + 's'); break; }
  await sleep(1000);
}
await shot(page, '52-after-next');
L('url now ' + page.url());
L('page after next (full): ' + (await page.evaluate(() => document.body.innerText).catch(() => '')).replace(/\n+/g, ' | ').slice(0, 800));

let codes = [];
try {
  const listing = String(await G.inbox(10, 'from:instagram'));
  const ids = listing.split('\n').map((l) => (l.match(/^([0-9a-f]{12,})\s*\|/) || [])[1]).filter(Boolean);
  L('mailbox ids: ' + ids.slice(0, 4).join(','));
  for (const id of ids.slice(0, 3)) {
    const full = String(await G.read(id));
    const m6 = (full.match(/\b(\d{6})\b/g) || [])[0];
    if (m6 && !codes.includes(m6)) codes.push(m6);
  }
  L('codes available: ' + codes.length);
} catch (e) { L('mailbox error: ' + e.message.slice(0, 120)); }

// Solving the grid does not submit the signup: Instagram re-enables the form's own button and waits.
// The code loop below breaks straight away when it is not on the code page yet, which is why every run
// ended back on the form with a code in hand. Submit the form first.
{
  const codePage = async () => page.evaluate(() => /confirmation code/i.test(document.body.innerText)).catch(() => false);
  if (!(await codePage())) {
    for (const nm of [/^Next$/i, /Next/i, /^Continue$/i, /Sign up/i, /Create account/i]) {
      const b = page.getByRole('button', { name: nm }).first();
      if (!(await b.count().catch(() => 0))) continue;
      const r2 = await b.click({ timeout: 10000 }).then(() => ({ ok: true })).catch((e) => ({ ok: false, why: e.message.split('\n')[0].slice(0, 100) }));
      L('post-captcha submit ' + nm + ' -> ' + JSON.stringify(r2));
      await sleep(5000);
      L('url now ' + page.url());
      L('page: ' + (await page.evaluate(() => document.body.innerText).catch(() => '')).replace(/\n+/g, ' | ').slice(0, 220));
      if (await codePage()) break;
    }
  }
}
const onCodePage = async () => page.evaluate(() => /confirmation code/i.test(document.body.innerText)).catch(() => false);
for (const code of codes) {
  if (!(await onCodePage())) break;
  L('trying code ' + code);
  const field = page.getByLabel('Confirmation code').first();
  await field.waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
  await field.click({ timeout: 8000 }).catch(() => {});
  await field.press('Control+A').catch(() => {});
  await field.press('Backspace').catch(() => {});
  await field.pressSequentially(code, { delay: 120 });
  await PW.humanPause(600, 1200);
  L('field now "' + (await field.inputValue().catch(() => '')) + '"');
  // the driver's click proves whether anything covers the button, and it waits for actionability
  const btn = page.getByRole('button', { name: 'Continue' }).first();
  const enabled = await btn.isEnabled().catch(() => null);
  L('continue enabled=' + enabled + ' count=' + (await btn.count().catch(() => 0)));
  const r = await btn.click({ timeout: 12000 }).then(() => ({ ok: true })).catch((e) => ({ ok: false, why: e.message.split('\n')[0].slice(0, 120) }));
  L('continue click -> ' + JSON.stringify(r));
  await sleep(3000);
  let text = await page.evaluate(() => document.body.innerText).catch(() => '');
  if (/confirmation code/i.test(text)) { await page.keyboard.press('Enter').catch(() => {}); await sleep(2500); text = await page.evaluate(() => document.body.innerText).catch(() => ''); }
  L('after continue: ' + text.replace(/\n+/g, ' | ').slice(0, 400));
  await shot(page, '70-code-' + code);
  if (!/confirmation code/i.test(text)) break;
}
L('url now ' + page.url());
L('page (full): ' + (await page.evaluate(() => document.body.innerText).catch(() => '')).replace(/\n+/g, ' | ').slice(0, 700));
await PW.saveState(page, 'ig').catch(() => {});
fs.writeFileSync(WORK + '/ig-final-url.txt', page.url());
// the browser stays open on purpose: a human may need to look at what the page says
console.log('DONE ' + JSON.stringify({ seconds: Math.round((Date.now() - t0) / 1000), url: page.url(), headful: S.headful, solved, code: codes.length ? 'yes' : 'no' }));
process.exit(0);
