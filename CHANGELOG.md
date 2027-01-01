# Changelog

Releases and their noteworthy changes. For the full detail, read the commit history —
each commit message states what changed and why.

The project versions in 0.x until it is declared stable: a 0.x release may change
anything without notice. After 1.0.0, semver applies.

## 0.2.2 — 2027-01-02

A changelog correction: the section that claimed releases before 0.2.0 now states there
were none.

### Fixed

- The trailing section was headed `0.1.0 and earlier` and said those releases predate the
  changelog. No release was ever tagged or published before v0.2.0 (the plugin manifest
  read `1.1.0` at one point, but it was never released). It is now `## Before 0.2.0` and
  says so.

## 0.2.1 — 2027-01-01

A guidance fix for the `agent-doc-size` warning: splitting an oversized agent doc now says to
check what asserts on its text before moving any of it.

### Changed

- **Splitting an oversized agent doc.** The playbook step and the `agent-doc-size` row now say
  to check who asserts on the doc's text first — tests, gate scripts and CI may assert literal
  strings inside it (e.g. `must_present(..., "CLAUDE", ...)`), and an asserted block must stay
  in place — and to put the rest in the notes directory the repository already uses
  (`docs/agent-notes/` or `references/`), not a fixed `docs/`. The audit message now says
  "move long detail to a notes file and link" instead of naming `docs/`.
- The README and release-workflow example tag follows the 0.x numbering (`v0.2.1`).

## 0.2.0 — 2027-01-01

The audit is harness-neutral and layout-agnostic, and a repository can declare its own
conventions in `.repo-structure-audit.json`. The built-in conventions are unchanged: a
repository with no configuration file is audited exactly as before.

### Added

- **Configuration.** A repository declares conventions in `.repo-structure-audit.json`:
  directory names (scratch, archive, quarantine, skip, dev, output), agent instruction
  files, root documents, packaging ignore files, package markers, document extensions,
  and the numeric limits. A JSON schema ships for editor completion and validation.
- **Per-directory conventions.** A configuration governs the directory that holds it and
  everything below; each key resolves independently, so a package can state one key of
  its own and inherit the rest.
- **Composition.** `extends` names other configuration files (paths relative to the
  naming file); `--config` may be given more than once. The first file named wins where
  they overlap.
- **Per-path exemptions.** `except` waives a convention at a path — as an array (the
  whole convention, built-ins included) or as an object (one declared entry, the other
  entries and the built-ins stay active). Exemptions union across the chain.
- **New checks.** `stale-script-path` (a script still points at a file that moved) and
  `stale-quarantine-path` (a restore command names a path that no longer exists).
  `packaging-exclusion` also fires when a shippable package has no ignore file at all.
- **New flags.** `--print-config` reports the conventions in effect; `--config <path>`
  names a configuration file explicitly.
- **Cross-harness agent docs.** `AGENTS.md`, `GEMINI.md`, `.github/copilot-instructions.md`
  and the other common instruction files are recognised alongside `CLAUDE.md`, and every
  agent instruction file is audited for size, links and stale paths.
- **Test suite.** `scripts/smoke-test.sh` — 171 assertions, running locally and in CI,
  replacing the inline shell in the workflow.
- **Release workflow.** A `v*` tag push verifies the tag matches `.claude-plugin/plugin.json`,
  runs the syntax check, the self-audit and the smoke-test suite on the tagged commit,
  packages the tree as `repo-structure-audit-v<version>.zip`, and publishes the GitHub
  release with the matching `CHANGELOG.md` section as its notes.

### Changed

- A directory counts as an archive only when it is marked as one: a README, or an
  explicitly dated quarantine name. An ordinary `spec/` directory is audited normally.
- A path that already carries an extension names exactly one file; `docs/notes.md` no
  longer resolves because a sibling `docs/notes.py` exists.
- The directory map may live in any agent instruction file, not only `README.md`.
- Registration requires a whole path segment, so "the HTML template engine" no longer
  registers a `temp/` directory.
- Every example in the documentation is synthetic rather than copied from a real
  workspace.

### Fixed

False positives confirmed by independent code reviews and by auditing the seven
repositories of a real workspace (419 warnings down to 1, and that one genuine):

- An extension-carrying path no longer resolves to a sibling with a different extension.
- A capitalised prose pair (`Api/Response`) no longer suppresses the inline-path check.
- Line counts no longer overshoot by one at the 800/1000-line limits.
- Repository-root absolute links, link targets with spaces, and angle-bracket targets are
  handled; `<https://example.com>` is a URL, not a path.
- A gitignored path that does not exist on disk is still recognised as ignored.
- The destination of a copy or move is not a stale reference.
- A missing audit target reports a clear error instead of a stack trace.

### Performance

- Ignore rules resolve in one batched `git check-ignore --stdin` call: 300 markdown
  files audit in ~1s against ~15s before.

## Before 0.2.0

No release was tagged or published before v0.2.0 — the plugin manifest read `1.1.0`
at one point, but it was never released. The commit history is the record.
