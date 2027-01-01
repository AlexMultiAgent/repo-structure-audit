# Documentation

The skill's own documentation: the design decisions behind it and the plans that
produced them.

- [Design](superpowers/specs/) — why the skill behaves the way it does. Each
  document records one feature: the intent, the approaches that were considered,
  and the decision that was taken.
- [Plans](superpowers/plans/) — the implementation plan for each design, written
  before the code, so the steps can be checked against what was built.

The user-facing documentation is in the repository root:

- [SKILL.md](../SKILL.md) — the workflow an agent follows: how to identify the
  target, how to run the check, how to read the findings, and how to reorganize
  a repository once the findings are understood.
- [README.md](../README.md) — the installation and the list of checks.
- [TODO.md](../TODO.md) — the work that is still open.

The audit script is in [scripts/](../scripts/). Run its test suite with
`bash scripts/smoke-test.sh`.
