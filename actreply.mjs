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

/**
 * Read every action in a reply, in order.
 * Returns { actions: [{op, n, value, raw}], done, unknown }. `unknown` lists reply lines that carried no
 * action, for the log; it is never an error on its own, because a model may add a word of prose.
 */
export function parseActionReply(text) {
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
      const value = cleanValue(tail);
      actions.push({ op: 'fill', n, value, raw });
    }
  }
  return { actions, done, unknown };
}

/**
 * Apply parsed actions in order. `exec` supplies:
 *   resolve(n)        -> the element for element number n, or null when the page has no such number
 *   click(element)    -> {ok, why?}
 *   fill(element, v)  -> {ok, why?}
 * The first action that cannot be applied stops the run: later actions are not attempted, and the
 * result names the action that failed, its element number and the reason.
 */
export async function applyActions(actions, exec) {
  const applied = [];
  for (let i = 0; i < actions.length; i++) {
    const a = actions[i];
    const where = 'action ' + (i + 1) + ' of ' + actions.length + ' (' + a.op + ' ' + a.n + (a.value ? ' ' + a.value : '') + ')';
    let el;
    try { el = await exec.resolve(a.n); } catch (e) { el = null; }
    if (!el) {
      return { ok: false, applied, failed: { index: i, action: a, where, error: 'no element [' + a.n + '] on this page' } };
    }
    let r;
    try {
      r = a.op === 'click' ? await exec.click(el) : await exec.fill(el, a.value);
    } catch (e) {
      r = { ok: false, why: String((e && e.message) || e).slice(0, 200) };
    }
    if (!r || r.ok === false) {
      return { ok: false, applied, failed: { index: i, action: a, where, error: (r && r.why) || 'the page did not accept it' } };
    }
    applied.push({ index: i, action: a, result: r });
  }
  return { ok: true, applied, failed: null };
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
