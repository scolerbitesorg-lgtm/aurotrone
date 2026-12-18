# The browser harness for a local model

`browserharness.mjs` drives a small local model through a real browser, one reply at a time. It is the
protocol the model-selection runs used on 18 Dec 2026, with one change: a reply that carries several
actions is applied whole.

## Protocol

The harness reads the page, numbers everything that can be acted on, and asks the model for the next
action. The model answers with action lines:

    CLICK 4
    FILL 4 Aarav Malik
    FILL 5 aarav@example.com
    FILL 6 Rainbow123
    CLICK 7

A reply may carry one line or several. `actreply.mjs` reads every `CLICK`/`FILL` in the order written and
`applyActions` applies them one after another. Numbers may be bracketed (`CLICK [1]`), lines may be
separated by a newline, a slash or a pipe, and a second action on the same line (`FILL 5 x CLICK 7`) is
split into two. Words after a click number are the control's label and are kept only for the log.

Why: Qwen2.5-7B-Instruct answers the mock signup form with all four form actions in one reply, correctly
mapped. A harness that reads only the first line throws away three correct actions and makes a person
repair the run. This one does not.

## Stopping

A walkthrough ends when the page has nothing left to act on, or when the model says `DONE`. The prompt
never asks for `DONE`: the harness notices the finish line rather than waiting for a word the model was
not told to say.


The first action that cannot be applied stops the run. Nothing after it is attempted, and the result says
which action failed, its element number and the reason:

    stopped at action 2 of 4 (fill 5 aarav@example.com): no element [5] on this page (applied 1 before it)

A reply that carries no action at all is a refusal, never an empty success.

## Running it

    # against a local llama-server (OpenAI-compatible, temperature 0)
    node browserharness.mjs --model-url http://127.0.0.1:8080/v1/chat/completions --out run.json

    # replay replies captured from a real run, same harness, no model call
    node browserharness.mjs --replies replies.jsonl --out run.json

The mock signup site is served from memory on 127.0.0.1, so a run needs no network, no account and no
captcha. `--chrome <path>` picks the browser binary (default `/usr/bin/google-chrome`).

## Tests

`test/actreply.test.mjs` covers a multi-action reply, a single-action reply, a bracketed number, two
actions on one line, a wrong element number, a reply that fails halfway, a reply with no action, and the
loop itself over a fake page.
