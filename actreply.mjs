// actreply.mjs - the action-line protocol between a local model and the browser harness.
//
// A small model does not reliably send one action per reply. Qwen2.5-7B-Instruct, on the mock signup
// used for model selection (18 Dec 2026), answered the form page with all four actions in one reply:
//
//   FILL 4 Aarav Malik / FILL 5 aarav@example.com / FILL 6 Rainbow123 / CLICK 7 Create account
//
// That reply is correct: right actions, right order, right element numbers. A harness that reads only
// the first line throws away three correct actions and makes a person repair the run. This module reads
// every action in a reply, in the order it was written, and applies them one after another. It stops at
// the first action that cannot be applied and says which one it was, so a wrong reply is never half
// applied in silence and never reported as success.
//
// Nothing here knows about a browser: the caller passes `resolve`, `click` and `fill`.

// One action start: CLICK 4, CLICK [4], FILL 4 text, TYPE 4 text. A model sometimes writes the number
// in brackets (Qwen's first screen answer was "CLICK [1]"), so brackets are accepted.
const START = /\b(CLICK|FILL|TYPE)\s*\[?\s*(\d+)\s*\]?/gi;

// Values are separated from the next action by a newline, a slash or a pipe - the three separators the
// models actually used. A second action written on the same line ("FILL 5 x CLICK 7") is split by START.
const SEP = /\s*(?:\r?\n|\s\/\s|\s\|\s)\s*/;

// A comma before the next action is a separator too: Qwen2.5-7B-Instruct wrote
// "FILL 4 Aarav Malik, FILL 5 aarav@example.com, ..." on the mock signup (18 Dec 2026), and a harness that
// does not split it turns the whole list into one wrong value. Only a comma that is followed by another
// action counts, so a value that itself carries a comma ("Malik, Aarav") is left whole.
const COMMA_BEFORE_ACTION = /,\s*(?=(?:CLICK|FILL|TYPE)\s*\[?\s*\d)/gi;

const cleanValue = (s) => String(s)
  .replace(/^\s*[-*]\s*/, '')                 // a bullet the model added
  .replace(/^["'`]|["'`]$/g, '')              // wrapping quotes around the whole value
  .replace(/\s+/g, ' ')
  .trim();

// The protocol line used to read "FILL n text", where "text" was a placeholder for the value. A model that
// copied the pattern literally typed the word into the field: Qwen2.5-Coder-7B-Instruct filled the
// practice.expandtesting.com register form with "text aaravtest" on 18 Dec 2026. The word is a protocol
// keyword, never part of a value, so it is dropped when a value follows it.
const KEYWORD_PREFIX = /^(?:text|value)\s+(?=\S)/i;
const cleanFillValue = (s) => cleanValue(s).replace(KEYWORD_PREFIX, '');

/**
 * Read every action in a reply, in order.
 * Returns { actions: [{op, n, value, raw}], done, unknown }. `unknown` lists reply lines that carried no
 * action, for the log; it is never an error on its own, because a model may add a word of prose.
 * `elements` is the numbered element list the model was shown; it is what lets a tool-trained model answer
 * in its own function-call JSON (see parseJsonCalls) instead of the CLICK/FILL lines.
 */
export function parseActionReply(text, elements = null) {
  const body = String(text ?? '')
    .replace(/```[a-z]*\n?/gi, '')            // a fenced block around the reply
    .replace(/<\/?think>/gi, '')
    .replace(COMMA_BEFORE_ACTION, '\n')       // "FILL 4 x, FILL 5 y" is two actions
    .trim();
  const actions = [];
  const unknown = [];
  const done = /\bDONE\b/.test(body);
  for (const segment of body.split(SEP)) {
    const seg = segment.trim();
    if (!seg) continue;
    const hits = [...seg.matchAll(START)];
    if (!hits.length) { if (!/^DONE$/i.test(seg)) unknown.push(seg.slice(0, 120)); continue; }
    for (let i = 0; i < hits.length; i++) {
      const h = hits[i];
      const op = h[1].toUpperCase();
      const n = Number(h[2]);
      const from = h.index + h[0].length;
      const to = i + 1 < hits.length ? hits[i + 1].index : seg.length;
      const tail = seg.slice(from, to);
      const raw = seg.slice(h.index, to).trim();
      if (!Number.isInteger(n) || n < 1) { unknown.push(raw.slice(0, 120)); continue; }
      if (op === 'CLICK') {
        // Words after the number are the control's label ("CLICK 7 Create account"); the number is what
        // identifies the control, so the label is kept only for the log.
        const label = cleanValue(tail);
        actions.push({ op: 'click', n, value: null, label, raw });
        continue;
      }
      const value = cleanFillValue(tail);
      actions.push({ op: 'fill', n, value, raw });
    }
  }
  if (!actions.length) {
    // No CLICK/FILL line at all: a tool-trained model may have answered in its own function-call JSON.
    const calls = parseJsonCalls(body, elements);
    if (calls) actions.push(...calls);
  }
  return { actions, done, unknown };
}

// ---- function-call replies ------------------------------------------------------------------------
//
// A model trained for tool calling answers in its own JSON, not in CLICK/FILL lines. Salesforce
// xLAM-2-8b-fc-r, on the mock signup (18 Dec 2026), sent:
//
//   [{"name": "fill_form", "arguments": {"name": "Aarav Malik", "email": "aarav@example.com",
//     "password": "Rainbow123"}}]
//
// That is a correct reply in the format the model was trained on. Refusing it says more about the harness
// than about the model, so a JSON call is translated into the same actions: an argument name is matched to
// the element whose label carries it ("email" -> the "Email" field), and an element number is used as is.

const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Find the element number whose label matches a field name from a tool call. Fields win over links. */
export function resolveByLabel(label, elements) {
  if (!elements || !elements.length) return null;
  const want = norm(label);
  if (!want) return null;
  const fields = elements.filter((e) => ['field', 'text', 'select', 'radio', 'checkbox'].includes(e.role));
  const pool = fields.length ? [...fields, ...elements] : elements;
  for (const e of pool) {
    const n = norm(e.name);
    if (n && (n === want || n.includes(want) || want.includes(n))) return e.n;
  }
  const words = want.split(' ').filter((w) => w.length > 2);
  for (const e of pool) {
    const n = norm(e.name);
    if (words.length && words.some((w) => n.includes(w))) return e.n;
  }
  return null;
}

/**
 * Translate a function-call reply into actions. Returns null when the reply is not JSON or carries no call,
 * so the caller can keep treating it as prose. `elements` is required to resolve a field name to a number.
 */
export function parseJsonCalls(text, elements = null) {
  const raw = String(text ?? '').replace(/```[a-z]*\n?/gi, '').replace(/```/g, '').trim();
  if (!/^[[{]/.test(raw)) return null;
  let data;
  try { data = JSON.parse(raw); } catch { return null; }
  const calls = Array.isArray(data) ? data
    : Array.isArray(data.tool_calls) ? data.tool_calls
      : (data.name || data.function || data.tool) ? [data] : [];
  const actions = [];
  for (const c of calls) {
    const fn = (c && c.function) || c || {};
    const name = String(fn.name || fn.tool || '').toLowerCase();
    let args = fn.arguments ?? fn.args ?? fn.parameters ?? {};
    if (typeof args === 'string') { try { args = JSON.parse(args); } catch { args = {}; } }
    if (!name && !args) continue;
    const clickLike = /click|press|tap|submit|select/.test(name);
    if (clickLike) {
      const cand = args.element ?? args.index ?? args.n ?? args.ref ?? args.target ?? args.label ?? args.text ?? args.name;
      let n = Number(cand);
      if (!Number.isInteger(n) || n < 1) n = resolveByLabel(cand, elements);
      if (n) actions.push({ op: 'click', n, value: null, label: typeof cand === 'string' ? cand : '', raw: raw.slice(0, 120) });
      continue;
    }
    const single = args.value ?? args.text ?? args.input;
    const key = args.element ?? args.index ?? args.n ?? args.field ?? args.label ?? args.name;
    const pairs = [];
    if (key !== undefined && single !== undefined) pairs.push([key, single]);
    else {
      for (const [k, v] of Object.entries(args)) {
        if (typeof v === 'string' || typeof v === 'number') pairs.push([k, String(v)]);
      }
    }
    for (const [k, v] of pairs) {
      let n = Number(k);
      if (!Number.isInteger(n) || n < 1) n = resolveByLabel(k, elements);
      if (n) actions.push({ op: 'fill', n, value: String(v), raw: raw.slice(0, 120) });
    }
  }
  return actions.length ? actions : null;
}

/**
 * Apply parsed actions in order. `exec` supplies:
 *   resolve(n)        -> the element for element number n, or null when the page has no such number
 *   click(element)    -> {ok, why?}
 *   fill(element, v)  -> {ok, why?, skipped?}
 * A skipped action is recorded separately and the batch continues. Any other failure stops the batch.
 */
export async function applyActions(actions, exec) {
  const applied = [];
  const skipped = [];
  for (let i = 0; i < actions.length; i++) {
    const a = actions[i];
    const where = 'action ' + (i + 1) + ' of ' + actions.length + ' (' + a.op + ' ' + a.n + (a.value ? ' ' + a.value : '') + ')';
    let el;
    try { el = await exec.resolve(a.n); }
    catch (e) {
      return { ok: false, applied, skipped, failed: { index: i, action: a, where, error: String((e && e.message) || e).slice(0, 200) } };
    }
    if (!el) {
      return { ok: false, applied, skipped, failed: { index: i, action: a, where, error: 'no element [' + a.n + '] on this page' } };
    }
    let r;
    try {
      r = a.op === 'click' ? await exec.click(el) : await exec.fill(el, a.value);
    } catch (e) {
      r = { ok: false, why: String((e && e.message) || e).slice(0, 200) };
    }
    if (!r || r.ok === false) {
      return { ok: false, applied, skipped, failed: { index: i, action: a, where, error: (r && r.why) || 'the page did not accept it' } };
    }
    if (r.skipped) {
      skipped.push({ index: i, action: a, note: 'skipped ' + r.skipped + ' [' + a.n + ']' });
      continue;
    }
    applied.push({ index: i, action: a, result: r });
  }
  return { ok: true, applied, skipped, failed: null };
}

/** Parse and apply in one step, so a caller cannot apply a reply it did not parse. */
export async function applyReply(text, exec) {
  const parsed = parseActionReply(text);
  if (!parsed.actions.length) {
    return { ok: false, parsed, applied: [], failed: { index: -1, action: null, where: 'reply', error: 'the reply carried no CLICK or FILL action' } };
  }
  const run = await applyActions(parsed.actions, exec);
  return { ...run, parsed };
}

/** One line per action, for a log or a report. */
export function describeActions(actions) {
  return (actions || []).map((a) => a.op.toUpperCase() + ' ' + a.n + (a.value ? ' ' + JSON.stringify(a.value) : (a.label ? ' (' + a.label + ')' : ''))).join(' -> ');
}

/** The line a person reads when a run stopped early. */
export function describeFailure(run) {
  if (!run || run.ok) return '';
  const f = run.failed || {};
  return 'stopped at ' + (f.where || 'the reply') + ': ' + (f.error || 'unknown reason') + ' (applied ' + (run.applied || []).length + ' before it)';
}
