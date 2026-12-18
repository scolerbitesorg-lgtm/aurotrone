// browserharness.mjs - drive a local model through a real browser, one reply at a time.
//
// The harness owns the loop: read the page, number what can be acted on, ask the model for the next
// action(s), apply every action in the reply in order (actreply.mjs), then read the page again. It is the
// same protocol the model-selection runs used on 18 Dec 2026 (a numbered element list, CLICK n / FILL n
// value / DONE), with one difference: a reply that carries several actions is applied whole instead of
// being cut to its first line.
//
// Run it against a real model:
//   node browserharness.mjs --model-url http://127.0.0.1:8080/v1/chat/completions --out run.json
// Replay replies captured from a run (same harness, no model call):
//   node browserharness.mjs --replies replies.jsonl --out run.json
// The mock site is served from memory on 127.0.0.1, so the run needs no network and no account.

import http from 'node:http';
import fs from 'node:fs';
import { parseActionReply, applyActions, describeActions, describeFailure } from './actreply.mjs';

// The mock signup the model-selection runs used: a landing screen, a form, a confirmation. The three nav
// links stay visible, which is why the form's fields are elements 4-6 and the button is 7 - the same
// numbering Qwen2.5-7B answered with.
export const MOCK_HTML = `<!doctype html><html><head><meta charset="utf-8"><title>Acme Demo Signup</title></head>
<body>
<nav><a href="#" id="nav-signup">Sign up now</a> <a href="#" id="nav-docs">Read the docs</a> <a href="#" id="nav-pricing">See pricing</a></nav>
<section id="landing"><h1>Acme Demo Signup</h1><p>Start your free account in a minute.</p></section>
<section id="form" hidden><h1>Create your account</h1>
  <label for="f-name">Full name</label><input id="f-name" name="name">
  <label for="f-email">Email</label><input id="f-email" name="email" type="email">
  <label for="f-password">Password</label><input id="f-password" name="password" type="password">
  <button id="f-create" type="button">Create account</button>
</section>
<section id="done" hidden><h1>Account created - Reference AC-4821</h1></section>
<script>
document.getElementById('nav-signup').addEventListener('click', (e) => {
  e.preventDefault();
  document.getElementById('landing').hidden = true;
  document.getElementById('form').hidden = false;
});
document.getElementById('f-create').addEventListener('click', () => {
  const v = (id) => document.getElementById(id).value.trim();
  if (!v('f-name') || !v('f-email') || !v('f-password')) { document.title = 'Acme Demo Signup - fill every field'; return; }
  document.getElementById('form').hidden = true;
  document.getElementById('done').hidden = false;
  document.title = 'Account created';
});
</script>
</body></html>`;

// The exact instruction the 18 Dec selection runs gave the model, with the FILL placeholder made explicit:
// the old line said "FILL n text", and a model copied "text" into the field (18 Dec 2026 real-site run).
export const SYSTEM_PROMPT = 'Reply with exactly one action line: CLICK n or FILL n <value>. In FILL n <value>, <value> is exactly the text to type into the field: do not add a type keyword to the value. Use FILL for text, select, radio and checkbox controls; use CLICK for buttons and links. Fill every editable required field before submitting, including Email if it is present and editable. Do not fill disabled or read-only fields.';
export const WORKED_EXAMPLES = [
  'Visible: [3] link "Register". Goal: open registration. Reply: CLICK 3',
  'Visible: [7] text "Email" (type email). Goal: enter demo@example.test. Reply: FILL 7 demo@example.test',
  'Visible: [5] text "Full name" (type text). Goal: enter Casey Example. Reply: FILL 5 Casey Example',
  'Visible: [9] button "Register". All required fields are filled. Reply: CLICK 9',
];

export function buildSystemPrompt({ system = SYSTEM_PROMPT, examples = false } = {}) {
  return examples ? system + '\nWorked examples (use the numbers and values from the current page, not these samples):\n' + WORKED_EXAMPLES.join('\n') : system;
}

export const GOAL = 'Create a new account. Name Aarav Malik, email aarav@example.com, password Rainbow123.';

// The page itself is the finish line. The mock signup answers a good form with "Account created -
// Reference AC-4821", and a model that got there has finished the job whether or not it also said DONE.
// Scoring the DONE word alone marked Qwen2.5-Coder-7B-Instruct as a failure on 18 Dec 2026 after it had
// created the account in turn 2, which is a bug in this harness, not in the model.
export const CONFIRMED = /(?:^|\n)\s*(?:account (?:was )?(?:successfully )?created|(?:user )?successfully registered|(?:user )?registered successfully|registration (?:completed successfully|successful|success)|reference\s+[A-Z]{2}-?\d{3,})(?=\s*(?:$|\n|[.!,:-]))/i;

/** Does this page say the job is done? Title or body text, the same page the model was shown. */
export function looksConfirmed(snap) {
  if (!snap) return false;
  return CONFIRMED.test(String(snap.title || '')) || CONFIRMED.test(String(snap.text || ''));
}

/**
 * Number what can be acted on right now: links, buttons, inputs, textareas and selects that are visible.
 * The number is also written onto the element as data-arow-n, so an action can be applied to exactly the
 * element the model was shown - not to whatever a selector happens to match later.
 */
export async function snapshot(page) {
  return page.evaluate(() => {
    const vis = (e) => { try { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 2 && r.height > 2 && cs.visibility !== 'hidden' && cs.display !== 'none'; } catch { return false; } };
    const clean = (value) => String(value || '').replace(/\s+/g, ' ').trim();
    const labelOf = (e) => clean(e.getAttribute('aria-labelledby')?.trim().split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent || '').join(' '))
      || clean(e.getAttribute('aria-label'))
      || clean(Array.from(e.labels || [], (label) => label.innerText || label.textContent).join(' '));
    // The heading a control sits under: a page can carry two forms with the same field labels
    // (automationexercise.com/login has a Login form and a "New User Signup!" form on one page, and a
    // model filled the login fields on 18 Dec 2026). The nearest heading before the control tells them apart.
    const heads = [...document.querySelectorAll('h1, h2, h3, h4, h5, legend, [role=heading]')].filter(vis);
    const sectionOf = (e) => {
      let best = '';
      for (const h of heads) {
        if (h.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING) best = String(h.innerText || h.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 50);
      }
      return best;
    };
    document.querySelectorAll('[data-arow-n]').forEach((e) => e.removeAttribute('data-arow-n'));
    const sel = 'a[href], button, input:not([type=hidden]), textarea, select, [role=button]';
    const els = [...document.querySelectorAll(sel)].filter(vis);
    const out = [];
    els.forEach((e, i) => {
      const n = i + 1;
      e.setAttribute('data-arow-n', String(n));
      const tag = e.tagName.toLowerCase();
      const kind = tag === 'select' ? 'select' : tag === 'textarea' ? 'text' : tag === 'input' && ['checkbox', 'radio'].includes(e.type) ? e.type
        : tag === 'input' && ['text', 'password', 'email', 'url', 'tel', 'search', 'number'].includes(e.type) ? 'text'
        : tag === 'input' && !['button', 'submit', 'reset', 'image'].includes(e.type) ? 'control' : 'button';
      const role = tag === 'a' ? 'link' : kind;
      const label = labelOf(e).slice(0, 80);
      const placeholder = clean(e.getAttribute('placeholder')).slice(0, 100);
      const inputType = tag === 'input' ? e.type : '';
      const name = (label || clean(e.innerText) || (role === 'button' ? clean(e.value) : '') || clean(e.name) || clean(e.id) || placeholder).slice(0, 80);
      // A filled value must not replace the element's label, and a password is never echoed as a value.
      const value = inputType === 'password' && e.value ? '[filled]' : (e.value || '');
      out.push({ n, role, name, label, placeholder, inputType, value, section: sectionOf(e), disabled: e.matches(':disabled'), readOnly: !!e.readOnly });
    });
    const forms = [];
    const controlNames = (e) => [labelOf(e), clean(e.innerText), clean(e.value)].filter(Boolean);
    for (const [formIndex, form] of Array.from(document.forms).entries()) {
      const members = [...new Set([...form.elements, ...form.querySelectorAll('[role="button"]')])].filter(vis);
      const buttons = members.flatMap((e) => {
        if (!e.matches('button,input[type="submit"],input[type="image"],input[type="button"],[role="button"]')) return [];
        if (e.form ? e.form !== form : e.closest('form') !== form) return [];
        const names = controlNames(e);
        const submitLabel = names.find((name) => /^(?:create (?:an? |your )?account|register|sign[\s-]*up|submit|place (?:an? |your )?order|complete)\b/i.test(name));
        return submitLabel ? [{ submitLabel, labels: names, n: Number(e.getAttribute('data-arow-n')) }] : [];
      });
      if (!buttons.length) continue;
      const required = [], invalid = [], radios = new Map();
      for (const e of members) {
        if (!e.matches('input,select,textarea') || e.form !== form || /^(?:hidden|button|submit|image|reset)$/.test(e.type)) continue;
        const label = labelOf(e);
        const heading = clean(e.closest('fieldset')?.querySelector(':scope > legend')?.textContent);
        const isRequired = e.required || label.includes('*') || Array.from(e.labels || []).some((item) => clean(item.textContent).includes('*'))
          || (e.type === 'radio' && heading.includes('*'));
        const name = label || e.name || e.id || 'field ' + e.getAttribute('data-arow-n');
        if ((e.willValidate && !e.validity.valid) || e.getAttribute('aria-invalid') === 'true') invalid.push(name);
        if (e.type === 'checkbox') continue;
        if (e.type === 'radio') {
          const key = e.name || e;
          const group = radios.get(key) || { name: heading || e.name || name, required: false, filled: false };
          group.required ||= isRequired;
          group.filled ||= e.checked;
          radios.set(key, group);
        } else if (isRequired) required.push({ name, filled: String(e.value ?? '').trim().length > 0 });
      }
      for (const group of radios.values()) if (group.required) required.push({ name: group.name, filled: group.filled });
      const validationAlert = Array.from(form.querySelectorAll('[role="alert"], .invalid-feedback, .field-validation-error')).some((e) => vis(e) && /\b(?:required|invalid|format|validation|must|missing)\b/i.test(e.textContent || ''));
      forms.push({ id: form.id || 'form-' + formIndex, buttons, requiredTotal: required.length, requiredFilled: required.filter((item) => item.filled).length,
        missing: required.filter((item) => !item.filled).map((item) => item.name), invalid, validationAlert });
    }
    return { url: location.href, title: document.title, text: (document.body.innerText || '').replace(/\n{2,}/g, '\n').trim().slice(0, 1200), elements: out, forms };
  });
}

/** Select one recognizable final form. Never call an ambiguous or zero-required-fields form complete. */
export function finalForm(snap, allow = []) {
  const norm = (s) => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();
  const allowed = new Set(allow.map(norm).filter(Boolean));
  const priority = (label) => /^(?:create|register)\b/i.test(label) ? 3 : (/^submit\b/i.test(label) ? 1 : 2);
  const candidates = (snap.forms || []).flatMap((form) => {
    const buttons = form.buttons.filter((button) => !button.labels.some((label) => allowed.has(norm(label))));
    buttons.sort((a, b) => priority(b.submitLabel) - priority(a.submitLabel));
    return buttons.length ? [{ ...form, submitLabel: buttons[0].submitLabel, score: priority(buttons[0].submitLabel) }] : [];
  }).sort((a, b) => b.score - a.score);
  if (!candidates.length || candidates[0].score === candidates[1]?.score) return null;
  if (candidates[0].score === 1 && (snap.forms || []).some((form) => form.buttons.some((button) => priority(button.submitLabel) > 1))) return null;
  return candidates[0];
}

/** The user message the model gets: the goal, the page text and the numbered elements. */
export function buildPrompt(snap, goal = GOAL) {
  const lines = ['GOAL: ' + goal, 'URL: ' + snap.url, 'TITLE: ' + snap.title, 'PAGE TEXT:', snap.text, 'ELEMENTS:'];
  let section = null;
  for (const e of snap.elements) {
    if (e.section && e.section !== section) { lines.push('--- section: ' + e.section + ' ---'); section = e.section; }
    const details = [e.placeholder && 'placeholder ' + JSON.stringify(e.placeholder), e.inputType && 'type ' + e.inputType, e.disabled && 'disabled', e.readOnly && 'read-only'].filter(Boolean);
    lines.push('[' + e.n + '] ' + e.role + ' ' + JSON.stringify(e.label || e.name || '')
      + (details.length ? ' (' + details.join(', ') + ')' : '')
      + (e.value ? ' = ' + JSON.stringify(e.value) : ''));
  }
  return lines.join('\n');
}

// Runs on the live element, not the label in the model reply or an earlier snapshot.
export function inspectControl(node, allow = []) {
  const control = node.closest('button,input,[role="button"]');
  const tag = control?.tagName.toLowerCase();
  const type = control?.type;
  const nativeSubmit = (tag === 'input' && ['submit', 'image'].includes(type))
    || (tag === 'button' && type === 'submit' && (control.form || control.getAttribute('type')?.toLowerCase() === 'submit'));
  const buttonLike = tag === 'button' || control?.getAttribute('role') === 'button' || (tag === 'input' && type === 'button');
  const labelledBy = buttonLike ? control.getAttribute('aria-labelledby')?.trim().split(/\s+/)
    .map((id) => control.ownerDocument.getElementById(id)?.textContent || '').join(' ') : '';
  const normalize = (value) => String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
  const labels = (buttonLike || nativeSubmit ? [control.innerText, control.value, control.getAttribute('aria-label'), labelledBy, control.getAttribute('title')] : []).map(normalize);
  const finalLabel = /^(?:register|create (?:an? |your )?account|place (?:an? |your )?order|confirm|submit|complete)\b/i;
  const allowed = allow.map(normalize).some((label) => label && labels.includes(label));
  const signupInForm = (control?.form || control?.closest('form')) && labels.some((label) => /^sign[\s-]*up\b/i.test(label));
  const submit = labels.some((label) => finalLabel.test(label)) || ((!!nativeSubmit || !!signupInForm) && !allowed);
  const fieldTag = node.tagName.toLowerCase();
  const kind = fieldTag === 'select' ? 'select' : fieldTag === 'input' && ['checkbox', 'radio'].includes(node.type) ? node.type
    : fieldTag === 'textarea' || (fieldTag === 'input' && ['text', 'password', 'email', 'url', 'tel', 'search', 'number'].includes(node.type)) ? 'text' : 'other';
  return {
    kind, submit, checked: !!node.checked,
    locked: !!(node.matches(':disabled') || node.readOnly || node.getAttribute('aria-disabled') === 'true' || node.getAttribute('aria-readonly') === 'true'),
  };
}

/** A browser driver over the numbered elements: what actreply's applyActions calls. */
export function driverFor(page, snap, stale = () => false, noSubmit = false, noSubmitAllow = []) {
  const byN = new Map(snap.elements.map((e) => [e.n, e]));
  const handle = (n) => page.$('[data-arow-n="' + n + '"]');
  return {
    resolve: async (n) => {
      if (stale()) throw Error('Page navigated during the action batch');
      if (!byN.has(n)) return null;
      const el = await handle(n);
      return el || null;
    },
    click: async (el) => {
      if (stale()) return { ok: false, why: 'Page navigated during the action batch' };
      try {
        if (noSubmit && (await el.evaluate(inspectControl, noSubmitAllow)).submit) return { ok: false, why: 'blocked submit' };
        if (stale()) return { ok: false, why: 'Page navigated during the action batch' };
        await el.click();
      } catch (e) { return { ok: false, why: String(e.message || e).slice(0, 160) }; }
      // A click that navigates destroys the page context; the click still happened, so the delay is best effort.
      try { await page.evaluate(() => new Promise((r) => setTimeout(r, 120))); } catch {}
      return { ok: true };
    },
    fill: async (el, value) => {
      if (stale()) return { ok: false, why: 'Page navigated during the action batch' };
      try {
        const state = await el.evaluate(inspectControl, noSubmitAllow);
        if (state.locked) return { ok: true, skipped: 'disabled' };
        if (noSubmit && state.submit) return { ok: false, why: 'blocked submit' };
        if (stale()) return { ok: false, why: 'Page navigated during the action batch' };
        if (state.kind === 'select') {
          const option = await el.evaluate((node, value) => {
            if (node.matches(':disabled') || node.getAttribute('aria-disabled') === 'true') return { locked: true };
            const options = [...node.options].filter((item) => !item.matches(':disabled'));
            const choice = options.find((item) => item.value === value) || options.find((item) => item.label.trim().toLowerCase() === value.trim().toLowerCase());
            return choice ? { value: choice.value } : {};
          }, String(value));
          if (option.locked) return { ok: true, skipped: 'disabled' };
          if (!Object.hasOwn(option, 'value')) return { ok: false, why: 'no matching enabled option' };
          if (stale()) return { ok: false, why: 'Page navigated during the action batch' };
          const selected = await el.select(option.value);
          return selected.includes(option.value) ? { ok: true } : { ok: false, why: 'option was not selected' };
        }
        if (state.kind === 'checkbox' || state.kind === 'radio') {
          const word = String(value).trim().toLowerCase();
          const off = /^(?:false|0|no|off|uncheck|unchecked)$/.test(word);
          if (state.kind === 'checkbox' && !off && !/^(?:true|1|yes|on|check|checked)$/.test(word)) return { ok: false, why: 'checkbox value must be checked or unchecked' };
          if (state.kind === 'radio' && off && state.checked) return { ok: false, why: 'select a different radio option to clear this one' };
          if (state.checked === !off) return { ok: true };
          await el.click();
          const checked = await el.evaluate((node) => node.checked);
          return checked === !off ? { ok: true } : { ok: false, why: 'control did not change' };
        }
        if (state.kind !== 'text') return { ok: false, why: 'not a text field' };
        const cleared = await el.evaluate((node) => {
          if (node.matches(':disabled') || node.readOnly || node.getAttribute('aria-disabled') === 'true' || node.getAttribute('aria-readonly') === 'true') return false;
          node.value = '';
          return true;
        });
        if (cleared === false) return { ok: true, skipped: 'disabled' };
        if (stale()) return { ok: false, why: 'Page navigated during the action batch' };
        await el.type(String(value), { delay: 12 });
        let got;
        try { got = await el.evaluate((node) => String(node.value ?? '')); } catch { return { ok: true }; }  // the page navigated; typing was already done
        if (got !== String(value)) return { ok: false, why: 'the field holds "' + got.slice(0, 40) + '" after typing' };
        return { ok: true };
      } catch (e) { return { ok: false, why: String(e.message || e).slice(0, 160) }; }
    },
  };
}

/** A real page navigates under the harness. Retry the read while the new document comes up. */
const TRANSIENT = /Execution context was destroyed|detached|navigating frame|Cannot find context|Page navigated during the action batch/i;

export async function snapshotRetry(page, tries = 4) {
  for (let i = 0; i < tries; i++) {
    let snap;
    try { snap = await snapshot(page); } catch (error) {
      if (!TRANSIENT.test(String(error?.message || error)) || i + 1 === tries) throw error;
      await new Promise((r) => setTimeout(r, 400 + i * 500));
      try { await page.waitForFunction(() => document.readyState !== 'loading', { timeout: 6000 }); } catch {}
      continue;
    }
    if (snap.elements.length || looksConfirmed(snap) || i + 1 === tries) return snap;
    // Navigation may finish before the controls appear. A blank initial read isn't a terminal state.
    if (i === 0) await settle(page, 900);
    await new Promise((r) => setTimeout(r, 100 * (i + 1)));
  }
  throw Error('snapshotRetry requires at least one attempt');
}

/** Let a click's navigation finish before the page is read again. Best effort, never fatal. */
export async function settle(page, ms = 6000) {
  try { await page.waitForNetworkIdle({ idleTime: 400, timeout: ms }); } catch {}
  try { await page.waitForFunction(() => document.readyState === 'complete', { timeout: ms }); } catch {}
}

const AD_HOSTS = [
  'doubleclick.net', 'googlesyndication.com', 'googleadservices.com', 'adservice.google.com', 'googletagservices.com',
];

export function stripVignette(raw) {
  let url;
  try { url = new URL(raw); } catch { return raw; }
  let changed = false;
  if (url.searchParams.has('google_vignette')) { url.searchParams.delete('google_vignette'); changed = true; }
  if (/^#google_vignette(?:$|[=?&])/i.test(url.hash)) { url.hash = ''; changed = true; }
  return changed ? url.href : raw;
}

export function isAdRequest(raw) {
  let url;
  try { url = new URL(raw); } catch { return false; }
  if (!['http:', 'https:'].includes(url.protocol)) return false;
  const host = url.hostname.replace(/\.$/, '');
  return AD_HOSTS.some((domain) => host === domain || host.endsWith('.' + domain)) || stripVignette(raw) !== raw;
}

async function installRequestGuards(page, { blockAds, blockPosts }) {
  if (!page.setRequestInterception) {
    if (blockPosts) throw Error('block-posts mode requires request interception');
    return null;
  }
  let blockedMain = 0;
  const onRequest = (request) => {
    if (request.isInterceptResolutionHandled()) return;
    const ad = blockAds && isAdRequest(request.url());
    const block = ad || (blockPosts && request.method() === 'POST');
    if (ad && request.isNavigationRequest() && request.frame() === page.mainFrame()) blockedMain++;
    void (block ? request.abort('blockedbyclient') : request.continue()).catch(() => {});
  };
  page.on('request', onRequest);
  try { await page.setRequestInterception(true); }
  catch (error) { page.off('request', onRequest); throw error; }
  return {
    blockedMain: () => blockedMain,
    async cleanup() {
      try { await page.setRequestInterception(false); }
      finally { page.off('request', onRequest); }
    },
  };
}

async function clearAdOverlays(page) {
  const current = page.url();
  const clean = stripVignette(current);
  await page.evaluate((current, clean) => {
    // Fragment changes can happen without a request. Don't reload or replay a form submission.
    if (location.href === current && current !== clean) history.replaceState(history.state, '', clean);
    // These are Google ad frame IDs; hide only the frame or its matching Google ad container.
    const seen = document.querySelectorAll('iframe[id^="aswift_"], iframe[name^="aswift_"]');
    for (const frame of seen) {
      const id = /^aswift_\d+$/.test(frame.id) ? frame.id : frame.name;
      if (!/^aswift_\d+$/.test(id)) continue;
      const host = document.getElementById(id + '_host');
      const ad = host?.contains(frame) ? host : frame;
      ad.style.setProperty('display', 'none', 'important');
    }
  }, current, clean);
}

/**
 * The loop. `ask(prompt)` returns the model's reply text. Every action in a reply is applied in order;
 * a reply that stops early ends the run with the failing action named. Returns a full trace.
 */
export async function runHarness(options) {
  const { page } = options;
  let revision = 0;
  const recordNavigation = (frame) => { if (frame === page.mainFrame()) revision++; };
  page.on?.('framenavigated', recordNavigation);
  let ads;
  try {
    const blockAds = options.blockAds !== false;
    if (blockAds || options.blockPosts) ads = await installRequestGuards(page, { blockAds, blockPosts: options.blockPosts });
    const result = await runTurns(options, () => revision, blockAds ? ads : null);
    if (result.turns.some((turn) => turn.blockedSubmit)) result.blockedSubmit = true;
    return result;
  } finally {
    page.off?.('framenavigated', recordNavigation);
    await ads?.cleanup().catch(() => {});
  }
}

async function runTurns({ page, ask, maxTurns = 8, startUrl, goal = GOAL, log = () => {}, noSubmit = false, noSubmitAllow = [] }, revision, ads) {
  const turns = [];
  const attempts = new Map();
  const progress = [];
  const recoveredValidations = new Set();
  const stats = (snap, form = finalForm(snap, noSubmitAllow)) => ({ url: snap.url, requiredFilled: form?.requiredFilled ?? 0, requiredTotal: form?.requiredTotal ?? 0 });
  const ready = (snap, form, turn) => {
    if (!noSubmit || !form?.requiredTotal || form.missing.length) return null;
    const note = 'form complete, submit blocked';
    const summary = { preSubmitComplete: true, blockedSubmit: true, submitLabel: form.submitLabel, note };
    turns.push({ turn, reply: null, actions: [], applied: [], ok: true, ...stats(snap, form), ...summary });
    log(note + ' (' + form.submitLabel + ')');
    return { ok: true, done: true, confirmed: false, ...summary, turns, final: snap };
  };
  const read = async () => {
    if (ads) {
      try { await clearAdOverlays(page); }
      catch (error) { if (!TRANSIENT.test(String(error?.message || error))) throw error; }
    }
    return snapshotRetry(page);
  };
  const restoreAfterAd = async (snap) => {
    const url = page.url();
    if (!url.startsWith('chrome-error:') && !isAdRequest(url)) return true;
    // Recover the previous view with a GET, not by replaying the click or a form submission.
    try { await page.goto(stripVignette(snap.url), { waitUntil: 'domcontentloaded' }); return true; }
    catch { return false; }
  };
  if (startUrl) {
    const blocked = ads?.blockedMain();
    try { await page.goto(ads ? stripVignette(startUrl) : startUrl, { waitUntil: 'domcontentloaded' }); }
    catch (error) {
      if (!ads || ads.blockedMain() === blocked) throw error;
      return { ok: false, done: false, turns, error: 'the starting page redirected to a blocked ad', final: null };
    }
  }
  for (let turn = 1; turn <= maxTurns; turn++) {
    const snap = await read();
    const form = finalForm(snap, noSubmitAllow);
    const current = stats(snap, form);
    const prior = turns.at(-1);
    let recovery;
    const record = (entry) => turns.push({ ...current, ...(recovery && { validationRecovery: recovery }), ...entry });
    const pageRevision = revision();
    const blocked = ads?.blockedMain();
    const stale = () => revision() !== pageRevision || ads?.blockedMain() !== blocked;
    // A confirmation page ends the run as a success before the model is asked anything: the job is done,
    // and asking again only invites it to wander back into the form.
    if (looksConfirmed(snap)) {
      record({ turn, reply: null, actions: [], applied: [], ok: true, done: true, confirmed: true, snap: { url: snap.url, title: snap.title } });
      return { ok: true, done: true, confirmed: true, turns, final: snap };
    }
    const complete = ready(snap, form, turn);
    if (complete) return complete;
    if (!noSubmit && prior?.submittedForm && prior.url === snap.url) {
      const rejected = (snap.forms || []).find((item) => item.id === prior.submittedForm.id);
      const fields = [...new Set([...(rejected?.missing || []), ...(rejected?.invalid || [])])].sort();
      if (fields.length || rejected?.validationAlert) {
        const validationKey = JSON.stringify([snap.url, prior.submittedForm.id, fields, !!rejected?.validationAlert]);
        if (!recoveredValidations.has(validationKey)) {
          recoveredValidations.add(validationKey);
          attempts.clear();
          progress.length = 0;
          recovery = { fields, note: 'submit validation failed; allowing one correction turn' };
          log('  ' + recovery.note + (fields.length ? ': ' + fields.join(', ') : ''));
        }
      }
    }
    const [twoBack, previous] = progress.slice(-2);
    if (twoBack && previous && twoBack.url === current.url && previous.url !== current.url
      && current.requiredFilled <= twoBack.requiredFilled && previous.requiredFilled <= twoBack.requiredFilled) {
      const error = 'loop: bouncing between ' + current.url + ' and ' + previous.url + ', no field progress';
      record({ turn, reply: null, actions: [], applied: [], ok: false, loop: true, error });
      return { ok: false, done: false, turns, error, final: snap };
    }
    progress.push(current);
    if (!snap.elements.length) {
      const error = 'no actionable elements or confirmation on the page';
      record({ turn, reply: null, actions: [], applied: [], ok: false, error });
      return { ok: false, done: false, turns, error, final: snap };
    }
    const validationHint = recovery ? '\nThe last submission did not pass validation. Correct the missing or invalid fields before submitting again.'
      + (recovery.fields.length ? ' Fields: ' + recovery.fields.map((field) => JSON.stringify(field)).join(', ') : '') : '';
    const prompt = buildPrompt(snap, goal) + validationHint + (prior?.blockedSubmit ? '\nThe previous submit click was blocked intentionally. Do not retry it. Fill any remaining fields.' : '');
    const reply = await ask(prompt, turn);
    if (stale()) {
      record({ turn, reply, actions: [], applied: [], navigated: true, ok: false, error: 'page changed while waiting for reply' });
      await settle(page);
      if (ads && ads.blockedMain() !== blocked && !await restoreAfterAd(snap)) {
        return { ok: false, done: false, turns, error: 'blocked an ad redirect, but could not restore the page', final: snap };
      }
      continue;
    }
    const parsed = parseActionReply(reply, snap.elements);
    log('turn ' + turn + ': reply ' + JSON.stringify(String(reply).slice(0, 200)));
    if (!parsed.actions.length) {
      record({ turn, reply, actions: [], applied: [], ok: false, error: 'the reply carried no CLICK or FILL action' });
      return { ok: false, done: false, turns, error: 'turn ' + turn + ': the reply carried no action', final: snap };
    }
    // Values filled by the previous batch are expected to change. The same ordered batch against the
    // same page text and controls is a loop, even if the model changed its separators or casing.
    const pageKey = JSON.stringify([snap.url, snap.title, snap.text, current.requiredFilled, snap.elements.map(
      ({ n, role, name, label, placeholder, inputType, section }) => [n, role, name, label, placeholder, inputType, section],
    )]);
    const batchKey = JSON.stringify(parsed.actions.map(({ op, n, value }) => [op, n, value]));
    const key = JSON.stringify([pageKey, batchKey]);
    if (attempts.has(key)) {
      const batch = parsed.actions.map(({ op, n }) => op.toUpperCase() + ' ' + n).join(' / ');
      const error = 'loop at ' + batch + ' (same batch as turn ' + attempts.get(key) + ')';
      record({ turn, reply, actions: parsed.actions, applied: [], ok: false, loop: true, error });
      return { ok: false, done: false, turns, error, final: snap };
    }
    const run = await applyActions(parsed.actions, driverFor(page, snap, stale, noSubmit, noSubmitAllow));
    const submitClick = run.applied.find(({ action }) => action.op === 'click' && (snap.forms || []).some((form) => form.buttons.some(({ n }) => n === action.n)));
    const submittedForm = submitClick && (snap.forms || []).find((form) => form.buttons.some(({ n }) => n === submitClick.action.n));
    // A click can start a navigation; let it land before the next read or the confirmation check.
    await settle(page);
    record({
      turn, reply, actions: parsed.actions, applied: run.applied, skipped: run.skipped,
      ok: run.ok, error: run.ok ? null : describeFailure(run), failed: run.failed || null,
      multi: parsed.actions.length > 1, ...(submittedForm && { submittedForm: { id: submittedForm.id, element: submitClick.action.n } }),
    });
    for (const skip of run.skipped) log('  ' + skip.note);
    log('  applied ' + run.applied.length + '/' + parsed.actions.length + (run.ok ? '' : ' - ' + describeFailure(run)));
    if (noSubmit && run.failed?.error === 'blocked submit') {
      turns[turns.length - 1].blockedSubmit = true;
      attempts.set(key, turn);
      continue;
    }
    if (ads && ads.blockedMain() !== blocked) {
      if (!await restoreAfterAd(snap)) {
        return { ok: false, done: false, turns, error: 'blocked an ad redirect, but could not restore the page', final: snap };
      }
      turns[turns.length - 1].blockedAd = true;
      attempts.set(key, turn);
      log('  blocked an ad redirect; reading the page again');
      continue;
    }
    if (!run.ok) {
      const after = await read();
      // A page that navigated under the turn is not a failure: the elements the model was shown belong to
      // the old document. The run takes a fresh snapshot and carries on from the new page. On
      // practice.expandtesting.com/register the submit navigated to /login mid-turn and the run stopped
      // with "Execution context was destroyed" (18 Dec 2026) while the page was perfectly usable.
      const failure = describeFailure(run);
      const navigated = stale() || after.url !== snap.url;
      if (navigated || TRANSIENT.test(failure)) {
        turns[turns.length - 1].navigated = true;
        log('  the page navigated mid-turn (' + snap.url + ' -> ' + after.url + '); continuing from the new page');
        continue;
      }
      return { ok: false, done: false, turns, error: 'turn ' + turn + ': ' + failure, final: after };
    }
    attempts.set(key, turn);
    if (parsed.done) {
      const after = await read();
      if (looksConfirmed(after)) return { ok: true, done: true, confirmed: true, turns, final: after };
      return ready(after, finalForm(after, noSubmitAllow), turn + 1) || { ok: false, done: false, turns, error: 'model said DONE without page confirmation', final: after };
    }
  }
  const final = await read();
  if (looksConfirmed(final)) return { ok: true, done: true, confirmed: true, turns, final };
  return ready(final, finalForm(final, noSubmitAllow), maxTurns + 1) || { ok: false, done: false, turns, error: 'no page confirmation in ' + maxTurns + ' turns', final };
}

/** Ask a llama-server (OpenAI-compatible) for the next reply. Temperature 0: the same page gives the same answer. */
export function llamaAsk({ url, system = SYSTEM_PROMPT, examples = false, timeoutMs = 120000 }) {
  const promptSystem = buildSystemPrompt({ system, examples });
  return async (prompt) => {
    const body = JSON.stringify({ messages: [{ role: 'system', content: promptSystem }, { role: 'user', content: prompt }], max_tokens: 200, temperature: 0 });
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body, signal: ac.signal });
      const j = await r.json();
      const c = j && j.choices && j.choices[0] && j.choices[0].message ? j.choices[0].message.content : '';
      return String(c || '');
    } finally { clearTimeout(t); }
  };
}

/** Serve the mock site on 127.0.0.1 and return its URL plus a close(). */
export function serveMock(html = MOCK_HTML) {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(html);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ url: 'http://127.0.0.1:' + port + '/', close: () => new Promise((r) => server.close(r)) });
    });
  });
}

// ---- CLI ----
const argOf = (name, def) => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : def; };
const flag = (name) => process.argv.includes('--' + name);
const repeatArg = (name) => process.argv.flatMap((arg, pos) => arg === '--' + name && process.argv[pos + 1] && !process.argv[pos + 1].startsWith('--') ? [process.argv[pos + 1]] : []);

if (import.meta.url === 'file://' + process.argv[1]) {
  const out = argOf('out', '');
  const repliesFile = argOf('replies', '');
  const modelUrl = argOf('model-url', '');
  // --url drives a real page instead of the mock signup; --goal replaces the goal line the model is given.
  const startUrlArg = argOf('url', '');
  const goal = argOf('goal', GOAL);
  // --shot saves a PNG of the page where the run ended, so a person can see what the model was looking at.
  const shot = argOf('shot', '');
  const maxTurns = Number(argOf('max-turns', '8')) || 8;
  const exec = argOf('chrome', process.env.CHROME_PATH || '/usr/bin/google-chrome');
  // A real page carries far more text than the mock signup, and on CPU a long prompt can outlast the
  // 120 s default: the automationexercise.com run died with "AbortError: This operation was aborted"
  // (18 Dec 2026). --model-timeout raises the wait for one reply, in seconds.
  const modelTimeoutMs = (Number(argOf('model-timeout', '120')) || 120) * 1000;
  const puppeteer = (await import('puppeteer-core')).default;
  const site = startUrlArg ? { url: startUrlArg, close: async () => {} } : await serveMock();
  const browser = await puppeteer.launch({ executablePath: exec, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const page = await browser.newPage();
  let ask;
  if (repliesFile) {
    const replies = fs.readFileSync(repliesFile, 'utf8').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => (l.startsWith('{') ? JSON.parse(l).reply : l));
    let i = 0;
    ask = async () => (i < replies.length ? replies[i++] : 'DONE');
  } else if (modelUrl) {
    ask = llamaAsk({ url: modelUrl, timeoutMs: modelTimeoutMs, examples: flag('examples') });
  } else {
    console.error('give --replies <file> (replay) or --model-url <llama-server chat/completions url>');
    process.exit(2);
  }
  // Blocking is on by default. Explicit switches are accepted; the last one wins.
  const blockAds = process.argv.lastIndexOf('--block-ads') >= process.argv.lastIndexOf('--no-block-ads');
  const run = await runHarness({ page, ask, startUrl: site.url, goal, maxTurns, blockAds, blockPosts: flag('block-posts'), noSubmit: flag('no-submit'), noSubmitAllow: repeatArg('no-submit-allow'), log: (m) => console.log(m) });
  const summary = {
    ok: run.ok, done: run.done, confirmed: !!run.confirmed, blockedSubmit: !!run.blockedSubmit, preSubmitComplete: !!run.preSubmitComplete, submitLabel: run.submitLabel || null, note: run.note || null, error: run.error || null,
    finalTitle: run.final && run.final.title, finalUrl: run.final && run.final.url,
    turns: run.turns.map((t) => ({ turn: t.turn, url: t.url, requiredFilled: t.requiredFilled, requiredTotal: t.requiredTotal, validationRecovery: t.validationRecovery || null, submitLabel: t.submitLabel || null, note: t.note || null, preSubmitComplete: !!t.preSubmitComplete, actions: t.actions.length, applied: t.applied.length, skipped: (t.skipped || []).map(({ note }) => note), ok: t.ok, error: t.error || null, blockedSubmit: !!t.blockedSubmit, plan: describeActions(t.actions) })),
  };
  console.log(JSON.stringify(summary, null, 2));
  if (out) fs.writeFileSync(out, JSON.stringify({ ...summary, trace: run.turns }, null, 2));
  if (shot) { try { await page.screenshot({ path: shot }); console.log('shot ' + shot); } catch (e) { console.error('shot failed: ' + e.message); } }
  await browser.close();
  await site.close();
  process.exit(run.ok ? 0 : 1);
}
