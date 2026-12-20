# CI in this fork is disabled

Upstream's 133 workflows need `.ci-harness/`, which OpenClaw does not publish, so they
cannot run here. `fork-ci.yml.disabled` is a self-contained install+build workflow:
rename it to `.github/workflows/fork-ci.yml` once a token with the `workflow` scope is
available (the current push token has repo contents scope only).
