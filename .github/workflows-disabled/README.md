# CI in this fork is disabled

Upstream's 133 workflows need `.ci-harness/`, which OpenClaw does not publish, so they
cannot run here. `fork-ci.yml.disabled` is a self-contained install+build workflow:
rename it to `.github/workflows/fork-ci.yml` once a token with the `workflow` scope is
available (the current push token has repo contents scope only).

## Differential guard block

`ci.yml`'s "Setup differential guard dependencies" block (guard setup, ripgrep setup,
main-push ratchets, main-push regressions) reads `.ci-harness/`, which this fork does not
have. That block now skips with a notice instead of failing: the harness checkout is
`continue-on-error`, a "Detect CI harness" step sets `present=false` when
`.ci-harness/.github/actions/setup-pnpm-store-cache/ensure-node.sh` is missing, the guard
setup step is gated on `present == 'true'`, and the shared harness node bootstrap falls
back to the runner's own Node. The rest of `ci.yml` still needs `.ci-harness/` and cannot
run without it.
