// A reply with several actions is applied whole, in order; a reply with one action still works; an action
// that cannot be applied stops the run and says which one it was. The parser and the applier are pure, so
// all of this runs without a browser. The last test drives the real loop over a fake page.
import { test } from 'node:test';
import assert from 'node:assert';
import { EventEmitter } from 'node:events';
import { parseActionReply, applyActions, applyReply, describeActions, describeFailure, parseJsonCalls } from '../actreply.mjs';
import { runHarness, buildPrompt, buildSystemPrompt, SYSTEM_PROMPT, looksConfirmed, isAdRequest, stripVignette, inspectControl, driverFor, snapshotRetry, finalForm } from '../browserharness.mjs';

// The reply Qwen2.5-7B-Instruct actually sent on the mock signup form page, 18 Dec 2026.
const REAL_MULTI = 'FILL 4 Aarav Malik / FILL 5 aarav@example.com / FILL 6 Rainbow123 / CLICK 7 Create account';

const page = (numbers) => {
  const seen = [];
  return {
    seen,
    exec: {
      resolve: async (n) => (numbers.includes(n) ? { n } : null),
      click: async (el) => { seen.push('click ' + el.n); return { ok: true }; },
      fill: async (el, v) => { seen.push('fill ' + el.n + '=' + v); return { ok: true }; },
    },
  };
};

test('a multi-action reply keeps every action, in the order it was written', () => {
  const p = parseActionReply(REAL_MULTI);
  assert.deepEqual(p.actions.map((a) => [a.op, a.n]), [['fill', 4], ['fill', 5], ['fill', 6], ['click', 7]]);
  assert.deepEqual(p.actions.map((a) => a.value), ['Aarav Malik', 'aarav@example.com', 'Rainbow123', null]);
  assert.equal(p.actions[3].label, 'Create account', 'the words after a click number are the control label');
  assert.equal(p.done, false);
  assert.deepEqual(p.unknown, []);
});

test('a multi-action reply is applied whole, not cut to its first line', async () => {
  const { exec, seen } = page([4, 5, 6, 7]);
  const run = await applyReply(REAL_MULTI, exec);
  assert.equal(run.ok, true);
  assert.equal(run.applied.length, 4);
  assert.deepEqual(seen, ['fill 4=Aarav Malik', 'fill 5=aarav@example.com', 'fill 6=Rainbow123', 'click 7']);
});

test('the one-action-per-line reply still works', async () => {
  const { exec, seen } = page([1]);
  const run = await applyReply('CLICK 1', exec);
  assert.equal(run.ok, true);
  assert.deepEqual(seen, ['click 1']);
  assert.equal(parseActionReply('CLICK 1').actions.length, 1);
});

test('the bracketed number a model writes is read as the same element', () => {
  assert.deepEqual(parseActionReply('CLICK [1]').actions.map((a) => [a.op, a.n]), [['click', 1]]);
  assert.deepEqual(parseActionReply('FILL [6] Rainbow123').actions.map((a) => [a.op, a.n, a.value]), [['fill', 6, 'Rainbow123']]);
});

test('two actions on one line are two actions, not one value', () => {
  const p = parseActionReply('FILL 5 aarav@example.com CLICK 7');
  assert.deepEqual(p.actions.map((a) => [a.op, a.n, a.value]), [['fill', 5, 'aarav@example.com'], ['click', 7, null]]);
});

test('a wrong element number stops the run and names the action', async () => {
  const { exec, seen } = page([4, 6, 7]);          // element 5 is not on the page
  const run = await applyReply(REAL_MULTI, exec);
  assert.equal(run.ok, false);
  assert.equal(run.applied.length, 1, 'only the first action ran');
  assert.equal(run.failed.index, 1);
  assert.match(run.failed.error, /no element \[5\]/);
  assert.match(describeFailure(run), /action 2 of 4 \(fill 5 aarav@example\.com\): no element \[5\]/);
  assert.deepEqual(seen, ['fill 4=Aarav Malik'], 'nothing after the failure was applied');
});

test('a half-failing reply applies the first actions, then stops and reports how far it got', async () => {
  const calls = [];
  const exec = {
    resolve: async (n) => (n === 7 ? null : { n }),
    click: async (el) => { calls.push('click ' + el.n); return { ok: true }; },
    fill: async (el, v) => {
      calls.push('fill ' + el.n);
      // the third field refuses the value, the way a page with a validation rule does
      return el.n === 6 ? { ok: false, why: 'the field rejected "Rainbow123"' } : { ok: true };
    },
  };
  const run = await applyReply(REAL_MULTI, exec);
  assert.equal(run.ok, false);
  assert.equal(run.applied.length, 2);
  assert.equal(run.failed.index, 2);
  assert.match(run.failed.error, /rejected "Rainbow123"/);
  assert.deepEqual(calls, ['fill 4', 'fill 5', 'fill 6'], 'the click after the failure never ran');
});

test('a reply with no action is a refusal, not an empty success', async () => {
  const { exec, seen } = page([1, 2, 3]);
  const run = await applyReply('I think the page wants a name first.', exec);
  assert.equal(run.ok, false);
  assert.match(run.failed.error, /no CLICK or FILL action/);
  assert.deepEqual(seen, []);
});

test('the loop applies a whole multi-action turn over a page it reads itself', async () => {
  // A fake page with the mock signup's two states: three nav links, then the form's three fields and its
  // button. snapshot() is the real one; only the DOM underneath is fake.
  let state = 'landing';
  const values = {};
  const elements = () => (state === 'landing'
    ? [{ n: 1, role: 'link', name: 'Sign up now' }, { n: 2, role: 'link', name: 'Read the docs' }, { n: 3, role: 'link', name: 'See pricing' }]
    : [{ n: 1, role: 'link', name: 'Sign up now' }, { n: 2, role: 'link', name: 'Read the docs' }, { n: 3, role: 'link', name: 'See pricing' },
      { n: 4, role: 'field', name: 'Full name' }, { n: 5, role: 'field', name: 'Email' }, { n: 6, role: 'field', name: 'Password' },
      { n: 7, role: 'button', name: 'Create account' }]);
  const fakePage = {
    evaluate: async () => ({ url: 'mock://acme', title: state === 'done' ? 'Account created' : 'Acme Demo Signup', text: state, elements: elements() }),
    $: async (sel) => {
      const n = Number(/\[data-arow-n="(\d+)"\]/.exec(sel)[1]);
      return {
        click: async () => { if (n === 1) state = 'form'; if (n === 7 && Object.keys(values).length === 3) state = 'done'; },
        evaluate: async (fn) => fn === inspectControl ? { kind: 'text' } : String(values[n] ?? ''),
        type: async (v) => { values[n] = v; },
      };
    },
  };
  const replies = ['CLICK 1', REAL_MULTI, 'DONE'];
  let i = 0;
  const run = await runHarness({ page: fakePage, ask: async () => replies[i++] });
  assert.equal(run.ok, true);
  assert.equal(run.done, true);
  assert.equal(run.turns[1].actions.length, 4, 'the form turn carried four actions');
  assert.equal(run.turns[1].applied.length, 4, 'all four were applied');
  assert.equal(run.turns[1].multi, true);
  assert.deepEqual(values, { 4: 'Aarav Malik', 5: 'aarav@example.com', 6: 'Rainbow123' });
  assert.equal(run.final.title, 'Account created');
});

test('the prompt shows the model the same numbers the applier uses', () => {
  const snap = { url: 'mock://acme', title: 't', text: 'page', elements: [{ n: 4, role: 'field', name: 'Full name', value: '' }] };
  assert.match(buildPrompt(snap), /\[4\] field "Full name"/);
  assert.equal(describeActions(parseActionReply(REAL_MULTI).actions).split(' -> ').length, 4);
});

test('a comma before the next action is a separator too', () => {
  const p = parseActionReply('FILL 4 Aarav Malik, FILL 5 aarav@example.com, FILL 6 Rainbow123, CLICK 7');
  assert.deepEqual(p.actions.map((a) => [a.op, a.n]), [['fill', 4], ['fill', 5], ['fill', 6], ['click', 7]]);
  assert.deepEqual(p.actions.map((a) => a.value), ['Aarav Malik', 'aarav@example.com', 'Rainbow123', null]);
});

test('a comma inside a value is not a separator', () => {
  const p = parseActionReply('FILL 4 Malik, Aarav');
  assert.deepEqual(p.actions.map((a) => [a.op, a.n, a.value]), [['fill', 4, 'Malik, Aarav']]);
});

test('a confirmation page is success even when the model never says DONE', async () => {
  // The same fake page as above, except the model keeps clicking after the account exists: the page says
  // "Account created - Reference AC-4821", so the run is done and no DONE word is needed.
  let state = 'landing';
  const values = {};
  const nav = [{ n: 1, role: 'link', name: 'Sign up now' }, { n: 2, role: 'link', name: 'Read the docs' }, { n: 3, role: 'link', name: 'See pricing' }];
  const elements = () => (state === 'form'
    ? [...nav, { n: 4, role: 'field', name: 'Full name' }, { n: 5, role: 'field', name: 'Email' }, { n: 6, role: 'field', name: 'Password' }, { n: 7, role: 'button', name: 'Create account' }]
    : nav);
  const fakePage = {
    evaluate: async () => ({
      url: 'mock://acme',
      title: state === 'done' ? 'Account created' : 'Acme Demo Signup',
      text: state === 'done' ? 'Account created - Reference AC-4821' : state,
      elements: elements(),
    }),
    $: async (sel) => {
      const n = Number(/\[data-arow-n="(\d+)"\]/.exec(sel)[1]);
      return {
        click: async () => { if (n === 1) state = 'form'; if (n === 7 && Object.keys(values).length === 3) state = 'done'; },
        evaluate: async (fn) => fn === inspectControl ? { kind: 'text' } : String(values[n] ?? ''),
        type: async (v) => { values[n] = v; },
      };
    },
  };
  const replies = ['CLICK 1', REAL_MULTI, 'CLICK 1', 'CLICK 1'];
  let i = 0;
  const run = await runHarness({ page: fakePage, ask: async () => replies[i++] });
  assert.equal(run.ok, true);
  assert.equal(run.confirmed, true);
  assert.equal(run.turns.length, 3, 'two action turns, then the confirmation turn that ends it');
  assert.equal(i, 2, 'the model was never asked again after the confirmation page appeared');
});

// Salesforce xLAM-2-8b-fc-r answers in its own function-call JSON. That is a correct reply in the format
// it was trained on, so it is translated to actions instead of being thrown away as "no action".
const FORM_ELEMENTS = [
  { n: 1, role: 'link', name: 'Sign up now' }, { n: 2, role: 'link', name: 'Read the docs' },
  { n: 3, role: 'link', name: 'See pricing' },
  { n: 4, role: 'field', name: 'Full name' }, { n: 5, role: 'field', name: 'Email' },
  { n: 6, role: 'field', name: 'Password' }, { n: 7, role: 'button', name: 'Create account' },
];
const REAL_XLAM = '[{"name": "fill_form", "arguments": {"name": "Aarav Malik", "email": "aarav@example.com", "password": "Rainbow123"}}]';

test('a function-call JSON reply is translated to actions by field label', () => {
  const p = parseActionReply(REAL_XLAM, FORM_ELEMENTS);
  assert.deepEqual(p.actions.map((a) => [a.op, a.n, a.value]), [
    ['fill', 4, 'Aarav Malik'], ['fill', 5, 'aarav@example.com'], ['fill', 6, 'Rainbow123'],
  ]);
});

test('a JSON click call resolves by element number and by label', () => {
  assert.deepEqual(parseActionReply('{"name":"click","arguments":{"element":7}}', FORM_ELEMENTS).actions.map((a) => [a.op, a.n]), [['click', 7]]);
  assert.deepEqual(parseActionReply('{"name":"click","arguments":{"element":"Create account"}}', FORM_ELEMENTS).actions.map((a) => [a.op, a.n]), [['click', 7]]);
});

test('JSON that carries no usable call stays a refusal, not a guess', () => {
  const p = parseActionReply('{"name":"search","arguments":{"query":"acme"}}', FORM_ELEMENTS);
  assert.equal(p.actions.length, 0);
  const q = parseActionReply('{"error":"rate limited"}', FORM_ELEMENTS);
  assert.equal(q.actions.length, 0);
});

test('a prose reply is still prose when it is not JSON', () => {
  assert.equal(parseJsonCalls('I would fill the name field first.', FORM_ELEMENTS), null);
  assert.equal(parseJsonCalls('CLICK 1', FORM_ELEMENTS), null);
});

// The old protocol line read "FILL n text". Qwen2.5-Coder-7B-Instruct copied the placeholder into the
// field: on practice.expandtesting.com/register it typed "text aaravtest" (18 Dec 2026). The keyword is
// dropped; a value that merely starts with those letters is left alone.
test('the protocol keyword "text" is not part of the filled value', () => {
  assert.equal(parseActionReply('FILL 11 text aaravtest').actions[0].value, 'aaravtest');
  assert.equal(parseActionReply('FILL 12 TEXT Rainbow123').actions[0].value, 'Rainbow123');
  assert.equal(parseActionReply('FILL 5 textbook').actions[0].value, 'textbook');
  assert.equal(parseActionReply('FILL 5 text').actions[0].value, 'text', 'a bare keyword is still a value');
});

// A page can carry two forms with the same labels; the prompt names the heading each control sits under so
// the model can pick the right one (automationexercise.com/login: Login vs "New User Signup!").
test('the prompt names the section a control sits under', () => {
  const prompt = buildPrompt({
    url: 'https://example.test/login', title: 'Login', text: 'page',
    elements: [
      { n: 1, role: 'field', name: 'Email', value: '', section: 'Login' },
      { n: 2, role: 'field', name: 'Password', value: '', section: 'Login' },
      { n: 3, role: 'field', name: 'Name', value: '', section: 'New User Signup!' },
      { n: 4, role: 'field', name: 'Email', value: '', section: 'New User Signup!' },
    ],
  });
  assert.equal(prompt.match(/--- section: Login ---/g).length, 1);
  assert.equal(prompt.match(/--- section: New User Signup! ---/g).length, 1);
  assert.ok(prompt.indexOf('--- section: New User Signup! ---') < prompt.indexOf('[3] field "Name"'));
});

// The submit navigated the page while the turn was still running: practice.expandtesting.com/register sent
// the browser to /login and the run stopped with "Execution context was destroyed" (18 Dec 2026). The turn
// ends there; the run takes a fresh snapshot of the new page and carries on.
test('a page that navigates mid-turn does not end the run', async () => {
  let state = 'form';
  const values = {};
  const url = () => (state === 'login' ? 'mock://login' : 'mock://register');
  const elements = () => (state === 'form'
    ? [{ n: 4, role: 'field', name: 'Username' }, { n: 5, role: 'field', name: 'Email' }, { n: 6, role: 'field', name: 'Password' }, { n: 7, role: 'button', name: 'Register' }]
    : [{ n: 1, role: 'field', name: 'Username' }, { n: 2, role: 'field', name: 'Password' }, { n: 3, role: 'button', name: 'Login' }]);
  const fakePage = {
    evaluate: async () => ({ url: url(), title: state === 'done' ? 'Account created' : 'Register', text: state, elements: elements() }),
    $: async (sel) => {
      const n = Number(/\[data-arow-n="(\d+)"\]/.exec(sel)[1]);
      return {
        click: async () => { if (n === 3 && state === 'login') state = 'done'; },
        evaluate: async (fn) => {
          if (fn === inspectControl) return { kind: 'text' };
          if (n === 6 && state === 'form') { state = 'login'; throw new Error('Execution context was destroyed, most likely because of a navigation.'); }
          return String(values[n] ?? '');
        },
        type: async (v) => { values[n] = v; },
      };
    },
  };
  const replies = ['FILL 4 aaravtest / FILL 5 testbdd@gmail.com / FILL 6 Rainbow123 / CLICK 7', 'FILL 1 aaravtest / FILL 2 Rainbow123 / CLICK 3'];
  let i = 0;
  const run = await runHarness({ page: fakePage, ask: async () => replies[i++] });
  assert.equal(run.ok, true, 'the run carried on past the navigation');
  assert.equal(run.done, true);
  assert.equal(run.turns.length, 3, 'turn 1 (cut by the navigation) + turn 2 + the confirmation read');
  assert.equal(run.turns[0].navigated, true, 'the cut turn is marked as a navigation');
  assert.equal(run.final.title, 'Account created');
});

// A real site words its finish line differently: OWASP Juice Shop answers a good registration with
// "Registration completed successfully. You can now log in." (18 Dec 2026 target list).
test('a registration confirmation counts as done too', () => {
  assert.equal(looksConfirmed({ title: '', text: 'Registration completed successfully. You can now log in.' }), true);
  assert.equal(looksConfirmed({ title: 'User Registered Successfully', text: '' }), true);
  assert.equal(looksConfirmed({ title: '', text: 'Registration form' }), false);
});

test('common explicit confirmations are accepted, examples and negations are not', () => {
  for (const text of ['Successfully registered.', 'Account Created', 'Registration successful!', 'Login\nSuccessfully registered, you can now log in.']) {
    assert.equal(looksConfirmed({ text }), true, text);
  }
  for (const text of ['Account not created', 'Application Error', 'Example: Account Created', 'Registration success rate', 'Not successfully registered']) {
    assert.equal(looksConfirmed({ text }), false, text);
  }
});

test('an empty error page is not a confirmed signup and does not ask the model', async () => {
  const page = { evaluate: async () => ({ title: 'Application Error', url: 'mock://error', text: '', elements: [] }) };
  const run = await runHarness({ page, ask: async () => assert.fail('nothing can be acted on') });
  assert.equal(run.ok, false);
  assert.equal(run.done, false);
});

test('worked examples are opt-in and the default system prompt is unchanged', () => {
  assert.equal(buildSystemPrompt(), SYSTEM_PROMPT);
  const prompt = buildSystemPrompt({ examples: true });
  assert.ok(prompt.startsWith(SYSTEM_PROMPT));
  assert.equal(prompt.match(/Reply: (CLICK|FILL) /g).length, 4);
});

test('a same-URL navigation discards remaining stale actions and takes a fresh snapshot', async () => {
  const page = new EventEmitter();
  const frame = {};
  page.mainFrame = () => frame;
  let state = 0;
  const lookups = [];
  page.evaluate = async () => ({
    url: 'mock://same', title: state === 2 ? 'Successfully registered' : 'Register', text: '',
    elements: [{ n: 1, role: 'button', name: state ? 'Confirm' : 'Continue' }, { n: 2, role: 'button', name: 'Wrong button' }],
  });
  page.$ = async (selector) => {
    lookups.push(selector);
    return { click: async () => { if (++state === 1) page.emit('framenavigated', frame); } };
  };
  const run = await runHarness({ page, maxTurns: 2, ask: async (_, turn) => turn === 1 ? 'CLICK 1 / CLICK 2' : 'CLICK 1' });
  assert.equal(run.confirmed, true, 'the final allowed turn may confirm signup');
  assert.equal(run.turns[0].navigated, true);
  assert.deepEqual(lookups, ['[data-arow-n="1"]', '[data-arow-n="1"]']);
  assert.equal(page.listenerCount('framenavigated'), 0);
});

test('a bare model DONE is not confirmation', async () => {
  const page = { evaluate: async () => ({ title: 'Register', url: 'mock://form', text: '', elements: [{ n: 1, role: 'button', name: 'Register' }] }) };
  const run = await runHarness({ page, ask: async () => 'DONE' });
  assert.equal(run.ok, false);
});

test('the prompt includes a field label, placeholder and type without replacing the label with its value', () => {
  const prompt = buildPrompt({
    url: 'mock://register', title: 'Register', text: '',
    elements: [{ n: 12, role: 'field', name: 'fallback', label: 'email', placeholder: 'Enter your email', inputType: 'email', value: 'casey@example.test' }],
  });
  assert.match(prompt, /\[12\] field "email" \(placeholder "Enter your email", type email\) = "casey@example.test"/);
});

function formForLoopTests() {
  const fields = { 11: '', 12: '' };
  const fills = [];
  const page = {
    evaluate: async () => ({ url: 'mock://register', title: 'Register', text: '', elements: Object.entries(fields).map(([id, value]) => ({
      n: Number(id), role: 'field', name: 'Field ' + id, value,
    })) }),
    $: async (selector) => {
      const n = Number(/\[data-arow-n="(\d+)"\]/.exec(selector)[1]);
      return { click: async () => {}, evaluate: async (fn) => fn === inspectControl ? { kind: 'text' } : fields[n], type: async (v) => { fields[n] = v; fills.push([n, v]); } };
    },
  };
  return { page, fills };
}

test('the same parsed batch on the same form stops before acting a second time', async () => {
  const { page, fills } = formForLoopTests();
  const replies = ['FILL 11 example / FILL 12 alternate', 'fill [11] example, fill [12] alternate'];
  const run = await runHarness({ page, maxTurns: 12, ask: async (_, turn) => replies[turn - 1] });
  assert.match(run.error, /^loop at FILL 11 \/ FILL 12 \(same batch as turn 1\)$/);
  assert.equal(run.turns.length, 2);
  assert.equal(run.turns[1].loop, true);
  assert.deepEqual(fills, [[11, 'example'], [12, 'alternate']]);
});

test('same operation and element with a different value is not treated as a repeated batch', async () => {
  const { page, fills } = formForLoopTests();
  const run = await runHarness({ page, maxTurns: 2, ask: async (_, turn) => 'FILL 11 variant-' + turn });
  assert.equal(run.turns.some((turn) => turn.loop), false);
  assert.deepEqual(fills, [[11, 'variant-1'], [11, 'variant-2']]);
});

test('the same action number on changed visible controls is allowed', async () => {
  let state = 0;
  const page = {
    evaluate: async () => ({ url: 'mock://register', title: state === 2 ? 'Account created' : 'Register', text: '', elements: [
      { n: 1, role: 'button', name: state ? 'Submit' : 'Next' },
    ] }),
    $: async () => ({ click: async () => { state++; } }),
  };
  const run = await runHarness({ page, maxTurns: 2, ask: async () => 'CLICK 1' });
  assert.equal(run.confirmed, true);
  assert.equal(state, 2);
});

test('ad blocking matches Google ad hostnames and vignette markers, not lookalikes or unrelated Google hosts', () => {
  for (const host of ['doubleclick.net', 'pagead2.googlesyndication.com', 'googleadservices.com', 'adservice.google.com', 'www.googletagservices.com']) {
    assert.equal(isAdRequest('https://' + host + '/test'), true, host);
  }
  for (const url of ['https://doubleclick.net.example.test/', 'https://notdoubleclick.net/', 'https://www.google.com/recaptcha/', 'https://example.test/?label=google_vignette', 'about:blank']) {
    assert.equal(isAdRequest(url), false, url);
  }
  assert.equal(isAdRequest('https://example.test/signup#google_vignette'), true);
  assert.equal(isAdRequest('https://example.test/signup?google_vignette=1'), true);
  assert.equal(stripVignette('https://example.test/signup?x=1&google_vignette=1#google_vignette'), 'https://example.test/signup?x=1');
});

function adRedirectPage() {
  const page = new EventEmitter();
  const signup = 'https://example.test/signup';
  const frame = {};
  let url = signup, registered = false;
  const blocked = [], visited = [], interception = [];
  page.mainFrame = () => frame;
  page.url = () => url;
  page.setRequestInterception = async (enabled) => { interception.push(enabled); };
  page.goto = async (u) => { visited.push(u); url = u; };
  page.evaluate = async (_fn, current) => current ? undefined : ({ url, title: registered ? 'Account created' : 'Register', text: '', elements: [
    { n: 1, role: 'link', name: 'Next' }, { n: 2, role: 'button', name: 'Register' },
  ] });
  page.$ = async (selector) => ({ click: async () => {
    if (selector.includes('2')) { registered = true; return; }
    const ad = 'https://example.test/?google_vignette=1';
    page.emit('request', {
      url: () => ad, isInterceptResolutionHandled: () => false, isNavigationRequest: () => true, frame: () => frame,
      abort: async () => { blocked.push(ad); url = 'chrome-error://chromewebdata/'; },
      continue: async () => { url = ad; },
    });
  } });
  return { page, signup, blocked, visited, interception };
}

test('a blocked ad redirect restores the page and asks again without repeating the click', async () => {
  const { page, signup, blocked, visited, interception } = adRedirectPage();
  const run = await runHarness({ page, startUrl: signup + '#google_vignette', maxTurns: 2, ask: async (_, turn) => 'CLICK ' + turn });
  assert.equal(run.confirmed, true);
  assert.equal(run.turns[0].blockedAd, true);
  assert.equal(blocked.length, 1);
  assert.deepEqual(visited, [signup, signup]);
  assert.deepEqual(interception, [true, false]);
  assert.equal(page.listenerCount('request'), 0);
});

test('ad blocking can be disabled', async () => {
  const { page, signup, interception } = adRedirectPage();
  const run = await runHarness({ page, startUrl: signup, blockAds: false, maxTurns: 1, ask: async () => 'CLICK 2' });
  assert.equal(run.confirmed, true);
  assert.deepEqual(interception, []);
});

function fakeControl(tag, { type = '', text = '', value = '', attrs = {}, form = null } = {}) {
  const node = { tagName: tag.toUpperCase(), type, innerText: text, value, form, getAttribute: (key) => attrs[key] ?? null, matches: (selector) => selector === ':disabled' && Boolean(attrs.disabled) };
  node.closest = (selector) => selector === 'form' ? form : ['button', 'input'].includes(tag) || attrs.role === 'button' ? node : null;
  return node;
}

test('the guard allows intermediate signup navigation but blocks a final control even when allow-listed', () => {
  assert.equal(inspectControl(fakeControl('input', { type: 'submit' })).submit, true);
  assert.equal(inspectControl(fakeControl('button', { type: 'submit', form: {}, text: 'Continue' })).submit, true);
  assert.equal(inspectControl(fakeControl('button', { type: 'button', text: '  Create\n Account ' })).submit, true);
  assert.equal(inspectControl(fakeControl('div', { attrs: { role: 'button', 'aria-label': 'Sign up now' } })).submit, false);
  assert.equal(inspectControl(fakeControl('a', { text: 'Register' })).submit, false);
  assert.equal(inspectControl(fakeControl('input', { type: 'email', value: 'register' })).kind, 'text');
  const next = fakeControl('button', { type: 'submit', form: {}, text: 'Signup' });
  assert.equal(inspectControl(next, ['Sign']).submit, true, 'only exact labels match');
  assert.equal(inspectControl(next, [' signup ']).submit, false);
  assert.equal(inspectControl(fakeControl('button', { type: 'button', text: 'Confirm order' }), ['Confirm order']).submit, true);
});

function submitGuardPage() {
  const fields = [fakeControl('input', { type: 'email' }), fakeControl('button', { type: 'button', text: 'Register' }), fakeControl('button', { type: 'button', text: 'Next' })];
  const clicked = [], fills = [];
  const page = new EventEmitter();
  page.setRequestInterception = async () => {};
  page.evaluate = async () => ({ url: 'mock://signup', title: 'Register', text: '', elements: fields.map((node, i) => ({ n: i + 1, role: i ? 'button' : 'field', name: node.innerText, value: node.value })) });
  page.$ = async (sel) => {
    const node = fields[Number(/\[data-arow-n="(\d+)"\]/.exec(sel)[1]) - 1];
    return {
      click: async () => { clicked.push(node.innerText); },
      evaluate: async (fn, ...args) => fn(node, ...args),
      type: async (value) => { fills.push(value); node.value = value; },
    };
  };
  return { page, clicked, fills };
}

test('no-submit records the blocked action, then allows missing fields to be filled next turn', async () => {
  const { page, clicked, fills } = submitGuardPage();
  const run = await runHarness({ page, blockAds: false, noSubmit: true, maxTurns: 2, ask: async (prompt, turn) => {
    if (turn === 1) return 'FILL 1 casey@example.test / CLICK 2 / CLICK 3';
    assert.match(prompt, /previous submit click was blocked/);
    return 'FILL 1 second@example.test';
  } });
  assert.equal(run.blockedSubmit, true);
  assert.equal(run.ok, false);
  assert.equal(run.turns[0].blockedSubmit, true);
  assert.equal(run.turns[0].applied.length, 1);
  assert.equal(run.turns[0].failed.action.n, 2);
  assert.equal(run.turns[1].applied.length, 1);
  assert.deepEqual(fills, ['casey@example.test', 'second@example.test']);
  assert.deepEqual(clicked, []);
});

test('a malformed FILL directed at a submit button does not click it in no-submit mode', async () => {
  const { page, clicked, fills } = submitGuardPage();
  const run = await runHarness({ page, blockAds: false, noSubmit: true, maxTurns: 1, ask: async () => 'FILL 2 example' });
  assert.equal(run.blockedSubmit, true);
  assert.deepEqual(clicked, []);
  assert.deepEqual(fills, []);
});

test('locked and unsupported controls are not clicked, cleared or typed into', async () => {
  const driver = driverFor({}, { elements: [] });
  for (const [node, reason] of [
    [fakeControl('input', { type: 'email', value: 'prefilled@example.test', attrs: { disabled: true } }), 'disabled field'],
    [Object.assign(fakeControl('input', { type: 'email', value: 'readonly@example.test' }), { readOnly: true }), 'disabled field'],
    [fakeControl('input', { type: 'file', value: 'unchanged' }), 'not a text field'],
  ]) {
    const oldValue = node.value;
    const el = { evaluate: async (fn, ...args) => { assert.equal(fn, inspectControl); return fn(node, ...args); },
      click: async () => assert.fail('no click'), type: async () => assert.fail('no typing') };
    const result = await driver.fill(el, 'replacement');
    if (reason === 'disabled field') assert.deepEqual(result, { ok: true, skipped: 'disabled' });
    else assert.deepEqual(result, { ok: false, why: reason });
    assert.equal(node.value, oldValue);
  }
});

test('select resolves exact value or enabled option label without typing', async () => {
  const driver = driverFor({}, { elements: [] });
  const option = (value, label, disabled = false) => ({ value, label, matches: () => disabled });
  const node = Object.assign(fakeControl('select'), { options: [option('a', 'Available'), option('b', 'Disabled', true)] });
  const selected = [];
  const el = { evaluate: async (fn, ...args) => fn(node, ...args), select: async (v) => { selected.push(v); return [v]; } };
  assert.equal((await driver.fill(el, 'available')).ok, true);
  assert.deepEqual(await driver.fill(el, 'b'), { ok: false, why: 'no matching enabled option' });
  assert.deepEqual(selected, ['a']);
});

test('checkbox fill is idempotent and radio fill clicks the requested option', async () => {
  const driver = driverFor({}, { elements: [] });
  for (const type of ['checkbox', 'radio']) {
    const node = Object.assign(fakeControl('input', { type }), { checked: false });
    let clicks = 0;
    const el = { evaluate: async (fn, ...args) => fn(node, ...args), click: async () => { node.checked = !node.checked; clicks++; } };
    assert.equal((await driver.fill(el, 'checked')).ok, true);
    assert.equal((await driver.fill(el, 'checked')).ok, true);
    assert.equal(clicks, 1);
    if (type === 'checkbox') assert.equal((await driver.fill(el, 'unchecked')).ok, true);
    else assert.equal((await driver.fill(el, 'unchecked')).ok, false);
  }
});

test('no-submit is independent of POST interception', async () => {
  for (const [flags, expected] of [
    [{ noSubmit: true }, ['continue POST', 'continue GET']],
    [{ noSubmit: true, blockPosts: true }, ['abort POST', 'continue GET']],
    [{ blockPosts: true }, ['abort POST', 'continue GET']],
  ]) {
    const page = new EventEmitter();
    const resolved = [];
    page.url = () => 'https://example.test/signup';
    page.setRequestInterception = async () => {};
    page.evaluate = async (_fn, current) => current ? undefined : { url: page.url(), title: 'Register', text: '', elements: [{ n: 1, role: 'button', name: 'Next' }] };
    await runHarness({ page, ...flags, maxTurns: 1, ask: async () => {
      for (const method of ['POST', 'GET']) page.emit('request', {
        url: () => page.url(), method: () => method, isInterceptResolutionHandled: () => false,
        abort: async () => { resolved.push('abort ' + method); }, continue: async () => { resolved.push('continue ' + method); },
      });
      return 'DONE';
    } });
    assert.deepEqual(resolved, expected);
  }
});

test('the worked examples use the same text and button roles as the snapshot', () => {
  const prompt = buildSystemPrompt({ examples: true });
  assert.match(prompt, /Visible: \[7\] text "Email" \(type email\)/);
  assert.match(prompt, /Visible: \[9\] button "Register"/);
  assert.doesNotMatch(prompt, /Visible: \[\d+\] field/);
});

test('a locked fill is reported as skipped and the remaining actions in the same batch run', async () => {
  const fields = {
    13: fakeControl('input', { type: 'email', value: 'saved@example.test', attrs: { disabled: true } }),
    14: fakeControl('input', { type: 'text' }),
  };
  const notes = [];
  const page = {
    evaluate: async () => ({ url: 'mock://signup', title: 'Register', text: '', elements: [{ n: 13, role: 'text' }, { n: 14, role: 'text' }] }),
    $: async (selector) => {
      const n = Number(/\[data-arow-n="(\d+)"\]/.exec(selector)[1]);
      return {
        evaluate: async (fn, ...args) => { if (n === 13) assert.equal(fn, inspectControl); return fn(fields[n], ...args); },
        type: async (value) => { assert.equal(n, 14); fields[n].value = value; },
      };
    },
  };
  const run = await runHarness({ page, maxTurns: 1, ask: async () => 'FILL 13 wrong@example.test / FILL 14 Casey', log: (note) => notes.push(note) });
  assert.equal(fields[13].value, 'saved@example.test');
  assert.equal(fields[14].value, 'Casey');
  assert.equal(run.turns[0].applied.length, 1);
  assert.equal(run.turns[0].skipped[0].note, 'skipped disabled [13]');
  assert.ok(notes.some((note) => note.includes('skipped disabled [13]')));
});

test('an empty mid-navigation snapshot is retried before the next model turn', async () => {
  let state = 'landing', reads = 0;
  const page = {
    evaluate: async (fn) => {
      if (fn.toString().includes('setTimeout')) return;
      if (state === 'landing') return { url: 'mock://landing', title: 'Landing', text: '', elements: [{ n: 1, role: 'link', name: 'Open' }] };
      if (state === 'done') return { url: 'mock://done', title: 'Account created', text: '', elements: [] };
      const elements = ++reads < 3 ? [] : [{ n: 2, role: 'button', name: 'Register' }];
      return { url: 'mock://register', title: 'Register', text: '', elements };
    },
    $: async () => ({ click: async () => { state = state === 'landing' ? 'register' : 'done'; } }),
  };
  const run = await runHarness({ page, maxTurns: 2, ask: async (_, turn) => 'CLICK ' + turn });
  assert.equal(reads, 3);
  assert.equal(run.confirmed, true);
});

test('an empty page is returned only after the snapshot retry limit', async () => {
  let reads = 0;
  const page = { evaluate: async () => { reads++; return { title: 'Application Error', text: '', elements: [] }; } };
  assert.deepEqual((await snapshotRetry(page, 3)).elements, []);
  assert.equal(reads, 3);
});

const statusForm = (submitLabel, requiredTotal, requiredFilled) => ({
  buttons: [{ submitLabel, labels: [submitLabel] }], requiredTotal, requiredFilled,
  missing: Array.from({ length: requiredTotal - requiredFilled }, () => 'Missing field'),
});

test('final form selection ignores allow-listed intermediate controls and ambiguous competing forms', () => {
  assert.equal(finalForm({ forms: [statusForm('Sign up', 1, 1)] }, ['SIGN UP']), null);
  assert.equal(finalForm({ forms: [statusForm('Register', 1, 1), statusForm('Create Account', 2, 0)] }), null);
  assert.equal(finalForm({ forms: [statusForm('Submit', 1, 1), statusForm('Create Account', 2, 0)] }).submitLabel, 'Create Account');
});

test('only a dry run can finish as form complete without submitting or claiming confirmation', async () => {
  const page = { evaluate: async () => ({ title: 'Signup', url: 'mock://signup', text: '', elements: [{ n: 1, role: 'button' }], forms: [statusForm('Create Account', 2, 2)] }) };
  const run = await runHarness({ page, noSubmit: true, blockAds: false, ask: async () => assert.fail('already complete') });
  assert.equal(run.ok, true);
  assert.equal(run.confirmed, false);
  assert.equal(run.preSubmitComplete, true);
  assert.equal(run.submitLabel, 'Create Account');
  assert.equal(run.note, 'form complete, submit blocked');
  assert.equal(run.turns[0].requiredFilled, 2);
  const standard = await runHarness({ page, ask: async () => 'DONE' });
  assert.equal(standard.ok, false);
});

test('incomplete and zero-required forms do not pass as dry-run completion', async () => {
  for (const form of [statusForm('Register', 2, 1), statusForm('Register', 0, 0)]) {
    const page = { evaluate: async () => ({ title: 'Signup', url: 'mock://signup', text: '', elements: [{ n: 1, role: 'button' }], forms: [form] }) };
    const run = await runHarness({ page, noSubmit: true, blockAds: false, ask: async () => 'DONE' });
    assert.equal(run.ok, false);
    assert.equal(Boolean(run.preSubmitComplete), false);
  }
});

function bouncingForm(progressOnReturn) {
  let clicks = 0;
  const page = {
    evaluate: async () => {
      const url = clicks % 2 ? 'mock://B' : 'mock://A';
      const filled = clicks >= 2 && progressOnReturn ? 1 : 0;
      return { url, title: 'Signup', text: '', elements: [{ n: 1, role: 'link' }], forms: [statusForm('Register', 2, filled)] };
    },
    $: async () => ({ click: async () => { clicks++; } }),
  };
  return page;
}

test('cross-page loop stops on A/B/A before asking again when fields are not progressing', async () => {
  const seen = [];
  const run = await runHarness({ page: bouncingForm(false), ask: async (_, turn) => { seen.push(turn); return 'CLICK 1'; } });
  assert.deepEqual(seen, [1, 2]);
  assert.equal(run.error, 'loop: bouncing between mock://A and mock://B, no field progress');
  assert.deepEqual(run.turns.map(({ url, requiredFilled }) => [url, requiredFilled]), [['mock://A', 0], ['mock://B', 0], ['mock://A', 0]]);
});

test('revisiting a page with more required fields filled is not classified as a bounce', async () => {
  const seen = [];
  const run = await runHarness({ page: bouncingForm(true), ask: async (_, turn) => { seen.push(turn); return turn < 3 ? 'CLICK 1' : 'DONE'; } });
  assert.deepEqual(seen, [1, 2, 3]);
  assert.equal(run.turns.at(-1).requiredFilled, 1);
  assert.doesNotMatch(run.error, /bouncing/);
});

function validationFixture({ missing = true, invalid = false } = {}) {
  let gaveValidZip = false, confirmed = false, clicks = 0;
  const page = {
    evaluate: async () => ({ title: confirmed ? 'Account created' : 'Register', url: 'mock://register', text: '', elements: [{ n: 1, role: 'text' }, { n: 2, role: 'button' }], forms: [{
      id: 'registration', buttons: [{ n: 2, submitLabel: 'Create Account', labels: ['Create Account'] }], requiredTotal: 1,
      requiredFilled: gaveValidZip || !missing ? 1 : 0, missing: !gaveValidZip && missing ? ['ZIP code'] : [], invalid: !gaveValidZip && invalid ? ['ZIP code'] : [],
    }] }),
    $: async (selector) => ({
      click: async () => { if (selector.includes('2')) { clicks++; confirmed = gaveValidZip; } },
      evaluate: async (fn) => fn === inspectControl ? { kind: 'text' } : gaveValidZip ? '00000' : '',
      type: async () => { gaveValidZip = true; },
    }),
  };
  return { page, clicks: () => clicks };
}

test('validation after a submit gives one correction turn and identifies a missing required field', async () => {
  const { page, clicks } = validationFixture();
  const run = await runHarness({ page, maxTurns: 3, ask: async (prompt, turn) => {
    if (turn === 2) assert.match(prompt, /last submission did not pass validation.*ZIP code/);
    return turn <= 2 ? 'CLICK 2' : 'FILL 1 00000 / CLICK 2';
  } });
  assert.equal(run.confirmed, true);
  assert.equal(clicks(), 3);
  assert.deepEqual(run.turns[1].validationRecovery.fields, ['ZIP code']);
  assert.equal(run.turns[2].validationRecovery, undefined);
});

test('repeating the same invalid submit still stops after its extra correction turn', async () => {
  const { page, clicks } = validationFixture({ missing: false, invalid: true });
  const run = await runHarness({ page, maxTurns: 8, ask: async () => 'CLICK 2' });
  assert.equal(clicks(), 2);
  assert.match(run.error, /^loop at CLICK 2/);
  assert.equal(run.turns.filter((turn) => turn.validationRecovery).length, 1);
});

test('a click with neither a missing field nor a validation error does not reset the loop', async () => {
  const { page, clicks } = validationFixture({ missing: false, invalid: false });
  const run = await runHarness({ page, maxTurns: 8, ask: async () => 'CLICK 2' });
  assert.equal(clicks(), 1);
  assert.match(run.error, /^loop at CLICK 2/);
});
