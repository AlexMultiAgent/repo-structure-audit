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
| `root-docs` | non-conventional markdown docs at the repo root (dated research/plan notes, topic docs) |
| `scratch-dir` | `tmp/`-style directories at the root that are not git-ignored |
| `packaging-exclusion` | developer dirs (`.claude/`, `tmp/`, …) an extension's `.vscodeignore` or a plugin's `.difyignore` does not exclude (root or package subdirectory) |
| `docs-index` | `docs/` with several markdown files but no `docs/README.md` index |
| `agent-doc-size` | any `CLAUDE.md`/`AGENTS.md` (root or package subdirectory) over 800 lines |
| `archive-note` | `plans/`/`specs/`/`archive/` folders anywhere in the repo without a README stating they are historical |
| `broken-link` | broken relative links in markdown (dated files and archive folders skipped) |
| `large-markdown` | markdown files over 1000 lines (info) |

See [SKILL.md](SKILL.md) for the agent workflow and fix playbook.

## License

Apache License 2.0 — see [LICENSE](LICENSE) and [NOTICE](NOTICE).
