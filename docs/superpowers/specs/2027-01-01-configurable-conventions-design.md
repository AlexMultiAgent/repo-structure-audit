# Configurable conventions — design

**Date:** 2027-01-01
**Status:** approved
**Scope:** the `repo-structure-audit` skill (script + docs)

## Intent

The audit script encodes one community's conventions: the temporary-directory names of a
JavaScript and Python project, the archive-folder names of a document workspace, the
agent instruction file names of Claude Code, the packaging ignore files of a VS Code
extension and a Dify plugin, and a handful of numeric thresholds. A repository whose
conventions differ cannot change any of them without editing the script — which is a
fork, and a fork does not survive the next release.

The intent is that a repository can declare its own conventions, and the script reads
them, so the skill applies unchanged to a Go monorepo, a Rust crate, a Chinese
government document workspace, or a Dify plugin as readily as to a Claude Code project.

## Why now

Two independent code reviews of the 2026-12-31 batch both had to reconstruct the
project's conventions from the script's constants to judge whether a finding was a true
positive. That is the smell: the script and the project it audits do not share a
declarative statement of the project's conventions.

## Goals

- A repository declares its conventions in one JSON file, read by the script.
- The declaration **extends** the built-in conventions rather than replacing them, so a
  project adds what is unusual to it without restating what is universal.
- The configuration is discoverable: a user who does not know the file exists finds it
  from the skill's documentation, and the script can print what it is using.
- An invalid configuration fails loudly and specifically. A typo that is silently ignored
  is the worst outcome: the user believes the tool is honouring their convention and it
  is not.

## Non-goals

- **Not a general rule engine.** The configuration names things; it does not express
  conditions or logic.
- **Not a way to disable checks.** A project cannot turn a check off. If a convention
  does not fit, the fix is a better convention or a better check.
- **Not a replacement for the built-in defaults.** They stay, and they stay correct for
  the projects they were written for.

## Constraints

- The script must keep running with no configuration file, and behave exactly as it
  does today.
- The script must keep its zero-dependency property: `JSON.parse` is built in, and no
  YAML or TOML parser may be introduced.
- The script must stay a single file that can be run as `node scripts/audit-repo.mjs`
  from any working directory.
- A configuration file must not be able to make the script unsound — a malformed
  pattern or a non-numeric threshold is an error, never a crash later.

## Approaches considered

### Where the configuration lives

| Approach | Trade-off |
|---|---|
| **A JSON file in the repository** — `.repo-structure-audit.json` | The repository states its own conventions next to the code they govern. One file, one format, no new machinery. **Chosen.** |
| Command-line flags | Every convention needs its own flag; the command line grows unbounded and the flags are not discoverable from the repository. Rejected. |
| Per-check `.auditrc` files scattered in the tree | Each check's conventions live apart; a reader cannot see the project's conventions in one place. Rejected. |

### How the configuration is expressed

The built-in conventions split into two kinds: name sets (`ARCHIVE_DIR_NAMES`,
`DEV_DIRS`, `PACKAGE_MARKERS`) and name patterns (`SCRATCH_DIR`, `QUARANTINE_DIR`).
A user must be able to express both without learning regular expressions.

| Approach | Trade-off |
|---|---|
| **Glob patterns, plus a `{date}` placeholder** | `work_*` and `quarantine-{date}` are readable by anyone who has used a shell. The placeholder names the one wildcard that actually recurs (a dated cleanup folder). **Chosen.** |
| Literal names only | Simplest to explain, but cannot express the motivating case: quarantine folders named `quarantine-YYYYMMDD/`. Rejected. |
| Raw regular expressions | Maximum power, and the user must escape every backslash through JSON. The configuration becomes the place where mistakes are easiest and least visible. Rejected. |

### How a configuration merges with the defaults

| Approach | Trade-off |
|---|---|
| **Lists extend the defaults; numbers override them** | The user writes only what differs. A list of names is a union; a threshold is a single value, where "extend" has no meaning. **Chosen.** |
| Everything replaces the defaults | The user must restate the built-ins to keep them, and the built-ins are long. Rejected. |
| Everything extends | A threshold cannot be "extended" — `agentDocLimit: 500` and `800` do not combine. Rejected. |

### Where the configuration is looked up

| Approach | Trade-off |
|---|---|
| **Nearest file wins, searched upward to the repository root** | A monorepo states its conventions once at its root and every package inherits them; a package with its own conventions overrides. The rule is one sentence. **Chosen.** |
| The file must sit in the audit root only | A monorepo package audited on its own would not find the root's conventions. Rejected. |
| Every file found on the way up is merged | The merge order and the precedence of two files that set the same key are hard to explain. Rejected. |

## The design

### File

`.repo-structure-audit.json` in the repository. Pure JSON: no comments, no trailing
commas (`JSON.parse` semantics). A UTF-8 byte-order mark is tolerated.

```json
{
  "$schema": "https://raw.githubusercontent.com/AlexMultiAgent/repo-structure-audit/main/schema/repo-structure-audit.schema.json",
  "quarantineDirs": ["quarantine-{date}"],
  "scratchDirs": ["work", "scratch_area"],
  "agentDocLimit": 500
}
```

### Discovery

1. `--config <path>` names the file explicitly and is used as given.
2. Otherwise the script searches from the audit root upward. The search stops after the
   git repository root — the root of a monorepo is the natural place for conventions
   that apply to every package. Outside a git repository the search reaches the
   filesystem root.
3. The first file found is the only file used. It is not merged with files further up.

### Keys

Directory names are matched against the directory's own name, case-insensitively. File
keys are matched exactly.

| Key | Kind | Matches | Built-in default |
|---|---|---|---|
| `scratchDirs` | glob | directory name | `tmp`, `temp`, `scratch`, `_tmp`, `临时*`, `暂存*` |
| `archiveDirs` | glob | directory name | `plan`, `plans`, `spec`, `specs`, `archive`, `archives`, `historical` |
| `quarantineDirs` | glob | directory name | `_待清理_*`, `_archive_{date}`, `archived-{date}`, … |
| `devDirs` | exact | directory name | `.claude`, `__pycache__`, `.venv`, `htmlcov`, … |
| `skipDirs` | exact | directory name | `node_modules`, `dist`, `build`, `target`, … |
| `outputDirs` | exact | directory name | `dist`, `build`, `out`, `target`, … |
| `agentDocs` | exact | repository-relative path | `CLAUDE.md`, `AGENTS.md`, `.claude/CLAUDE.md`, … |
| `rootDocs` | exact | file name | `README.md`, `LICENSE.md`, `CONTRIBUTING.md`, … |
| `ignoreFiles` | exact | file name | `.vscodeignore`, `.difyignore` |
| `packageMarkers` | exact | file name | `package.json`, `manifest.yaml`, `pyproject.toml`, … |
| `documentExtensions` | exact | file extension | `.md`, `.docx`, `.pdf`, … |
| `agentDocLimit` | integer | lines in an agent instruction file | `800` |
| `markdownLineLimit` | integer | lines in any markdown file | `1000` |
| `rootClutterThreshold` | integer | loose documents at the workspace root | `10` |

A numeric threshold of `0` disables that check. A glob is compiled to a regular
expression anchored at both ends; `*` matches any run of characters except `/`, `**`
matches across `/`, `?` matches one character, and `{date}` expands to
`\d{4}-\d{2}-\d{2}`, `\d{4}_\d{2}_\d{2}` or `\d{8}`.

### Validation

An invalid configuration is reported and the script exits `2` before any check runs:

```
error: invalid configuration at /repo/.repo-structure-audit.json:
  - unknown key "scratchDir" (did you mean "scratchDirs"?)
  - "agentDocLimit" must be a non-negative integer, got "500 lines"
  - "quarantineDirs[0]" must be a non-empty string
```

The `$schema` key is accepted and ignored.

### Effective settings

The script computes one settings object from the built-in defaults and the
configuration, and every check reads from it. A configuration therefore cannot change
what a check *means* — only what names it recognises.

The settings module lives in `scripts/settings.mjs` so the loading and validation logic
is testable on its own and `audit-repo.mjs` stays a thin consumer of it.

### Documentation

- `README.md` gains a "Configuration" section: the file name, the discovery rule, every
  key with its default, and the glob syntax.
- `SKILL.md` states that a repository may declare conventions, so the agent does not
  report a convention the project has already declared otherwise.
- `schema/repo-structure-audit.schema.json` gives editors completion and validation.
  A smoke test asserts the schema's properties and the script's accepted keys are the
  same set, so the two cannot drift.

## Testing

- A smoke test asserts that a repository with a configuration file gets the added
  convention recognised and the built-in ones still recognised.
- A smoke test asserts each validation failure mode: unknown key, wrong type, negative
  threshold.
- A smoke test asserts the discovery rule: a configuration in a parent directory is
  found, and the nearest one wins.
- A smoke test asserts `--print-config` reports the effective settings.
- The existing 110 assertions continue to pass, unchanged: a repository with no
  configuration behaves exactly as before.

## What is left to the builder

Implement the settings module, wire the checks to it, add the schema, document the
configuration, and add the tests. The decisions above are settled; the mechanics are
the builder's.
