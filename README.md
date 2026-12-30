# repo-structure-audit

A Claude Code skill that audits a repository's layout — documentation tree, root artifacts,
agent instruction files, archive folders, links and packaging exclusions — with a read-only
Node script, then guides judgment-driven fixes.

## Install

Copy this folder into your personal skills directory:

```bash
git clone https://github.com/AlexMultiAgent/repo-structure-audit.git \
  ~/.claude/skills/repo-structure-audit
```

Claude Code picks it up automatically for every project.

## Run the check manually

From a repository you want to audit:

```bash
node ~/.claude/skills/repo-structure-audit/scripts/audit-repo.mjs [repo-root] [--fail]
```

The script is read-only and needs only Node. `--fail` exits 1 when any warning is reported (for CI).

## Checks

| Check | What it flags |
| --- | --- |
| `root-artifacts` | build output at the repo root (`*.vsix`, `*.tgz`, `*.zip`, `*.log`, …) |
| `root-docs` | non-conventional markdown docs at the repo root that are not registered in the root README/CLAUDE.md (or `.claude/CLAUDE.md` / `.claude/AGENTS.md`); registered rulebooks are INFO (standard GitHub community files such as `SUPPORT.md` are allowed) |
| `scratch-dir` | `tmp/`-style directories at the root that are not git-ignored |
| `numbered-dir-gap` | numbered top-level folders (`01_…`, `02_…`) with a missing number (document workspaces) |
| `unregistered-dir` | top-level folders not mentioned in the root README map (document workspaces) |
| `packaging-exclusion` | developer dirs (`.claude/`, `tmp/`, `.pytest_cache/`, `.ruff_cache/`, `__pycache__/`, `.venv/`, …) an extension's `.vscodeignore` or a plugin's `.difyignore` does not exclude (root or package subdirectory) |
| `docs-index` | `docs/` with several markdown files (counted recursively) but no `docs/README.md` index |
| `agent-doc-size` | any `CLAUDE.md`/`AGENTS.md` (root, `.claude/`, or package subdirectory) over 800 lines |
| `archive-note` | `plans/`/`specs/`/`archive/` and dated quarantine folders (`_待清理_YYYYMMDD/`, `_archive_*`) without a README stating provenance and how to restore |
| `cache-artifacts` | regenerated `__pycache__/` or `*.pyc` outside a quarantine/archive folder (git-ignored caches are skipped) |
| `empty-file` | zero-byte document-like files (likely truncated downloads) — info |
| `broken-link` | broken relative links in markdown (dated files and archive folders skipped) |
| `inline-path` | backticked project-relative paths in current docs that do not resolve from the repo root, file directory or package root (historical move/rename rows, code refs `file.py:324` / `file.py::symbol`, git-ignored runtime paths, negated anti-examples, upstream/external-repository citations (`owner/repo`, `github.com/` URLs) and English historical wording (`matched`, `resolved to`, `previously`) skipped) |
| `mixed-line-endings` | markdown files mixing CRLF and LF (historical snapshots skipped; includes git index/worktree eol state when in a git repo) |
| `large-markdown` | markdown files over 1000 lines (info) |

See [SKILL.md](SKILL.md) for the agent workflow and fix playbook.

## License

Apache License 2.0 — see [LICENSE](LICENSE) and [NOTICE](NOTICE).
