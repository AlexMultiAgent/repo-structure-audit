# repo-structure-audit

A Claude Code skill that audits a repository's layout — documentation tree, root artifacts,
agent instruction files, archive folders, links and packaging exclusions — with a read-only
Node script, then guides judgment-driven fixes.

## Install

### Claude Code — personal skill

```bash
git clone https://github.com/AlexMultiAgent/repo-structure-audit.git \
  ~/.claude/skills/repo-structure-audit
```

Claude Code picks it up automatically for every project. For one repository only, clone into
`<repo>/.claude/skills/repo-structure-audit` instead.

### Claude Code — plugin marketplace

```text
/plugin marketplace add AlexMultiAgent/repo-structure-audit
/plugin install repo-structure-audit --marketplace AlexMultiAgent/repo-structure-audit
```

### Other agents (Codex, Cursor, …)

The folder follows the Agent Skills open standard (`SKILL.md` + `scripts/`). With Vercel Labs'
community `skills` CLI:

```bash
npx skills add AlexMultiAgent/repo-structure-audit
```

It installs into `.agents/skills/` and links it into `.claude/skills/`.

Nothing is auto-discovered just because the repository is public — pick one of the install paths
above.

## Run the check manually

From a repository you want to audit:

```bash
node ~/.claude/skills/repo-structure-audit/scripts/audit-repo.mjs [repo-root] [--fail]
```

The script is read-only and needs only Node. `--fail` exits 1 when any warning is reported (for CI).

## Checks

| Check | What it flags |
| --- | --- |
| `root-artifacts` | build output at the repo root (`*.vsix`, `*.difypkg`, `*.tgz`, `*.zip`, `*.log`, …) |
| `root-docs` | non-conventional markdown docs at the repo root that are not registered in the root README/CLAUDE.md (or `.claude/CLAUDE.md` / `.claude/AGENTS.md`); registered rulebooks are INFO (standard GitHub community files such as `SUPPORT.md`, `GOVERNANCE.md` are allowed) |
| `scratch-dir` | `tmp/`-style directories at the root (`tmp`, `temp`, `scratch`, `_check_tmp`, `_tmp`, `临时…`) that are not git-ignored (git repo) or not registered in README.md (non-git workspace) |
| `directory-map` | a non-git workspace with ≥3 top-level folders and no root README.md / CLAUDE.md directory map |
| `root-clutter` | ≥10 loose files at the root of a non-git document workspace (info — group them by the structure optimization pass) |
| `sync-conflict` | cloud-drive sync conflict copies (`_冲突文件_*`, `*.sync-conflict-*`) outside a quarantine dir; the message reports whether the copy is byte-identical to the sibling original (safe to quarantine) or differs (compare manually) |
| `numbered-dir-gap` | numbered top-level folders (`01_…`, `02_…`) with a missing number (document workspaces) |
| `unregistered-dir` | top-level folders not mentioned in the root README map (document workspaces) |
| `packaging-exclusion` | developer dirs (`.claude/`, `tmp/`, `.pytest_cache/`, `.ruff_cache/`, `__pycache__/`, `.venv/`, `htmlcov/`, …) an extension's `.vscodeignore` or a plugin's `.difyignore` does not exclude (root or package subdirectory; last matching rule wins and `!` negations re-include; a file-level pattern such as `.claude/settings.local.json` does not exclude the whole directory) |
| `docs-index` | `docs/` with several markdown files (counted recursively) but no case-insensitive `docs/README.md` / `docs/INDEX.md` index |
| `agent-doc-size` | any `CLAUDE.md`/`AGENTS.md` (root, `.claude/`, or package subdirectory) over 800 lines |
| `archive-note` | `plans/`/`specs/`/`archive/` and dated quarantine folders (`_待清理_YYYYMMDD/`, `_archive_*`) without a README stating provenance and how to restore |
| `cache-artifacts` | regenerated `__pycache__/` or `*.pyc` outside a quarantine/archive folder (git-ignored caches are skipped) |
| `empty-file` | zero-byte document-like files (likely truncated downloads) — info |
| `broken-link` | broken relative links in markdown (dated files and dated folders, archive folders, `CHANGELOG.md`, git-ignored doc trees, and links carrying a `:line` / `#L` code-ref suffix are skipped) |
| `inline-path` | backticked project-relative paths in current docs that do not resolve from the repo root, file directory or package root (dated snapshot files/folders, git-ignored doc trees, historical move/rename wording — `原引用`, `已并入`, `现权威`, `文件不存在`, `已迁至`, `前身`, `matched`, `no longer exists`, `不在树里`, `未入库`, … — and wrapped blockquotes, code refs `file.py:324` / `file.py:41,47` / `file.py#symbol()` / `file.py::symbol` / `file.py:symbol` / class or member names resolving to a source file, git-ignored runtime paths, negated anti-examples (`不要写 …`; bare `别` in 分别/特别 is not a negation), elided `…` / `...` paths, placeholder templates (`YYYY-MM-DD`, `NNN`), upstream/external-repository citations (`owner/repo`, `github.com/` URLs; path-like `cmd/tool.go` and `Windows/Linux` are not repo citations) skipped) |
| `mixed-line-endings` | markdown files mixing CRLF and LF (historical snapshots skipped; includes git index/worktree eol state when in a git repo) |
| `large-markdown` | markdown files over 1000 lines (info) |

See [SKILL.md](SKILL.md) for the agent workflow and fix playbook.

## Workflow notes

- **Structure optimization pass:** after the mechanical findings, the skill designs and (with
  the user's confirmation when existing cited paths change) applies a target layout — numbered
  stage folders for document workspaces, loose root documents grouped into them, scratch and
  sync-conflict copies registered/quarantined, and the root README.md directory map updated.
- **Multi-repository workspaces:** when the working directory is not itself a git repository and
  contains several child repositories, the agent audits each repository separately (one script run
  per repository root) instead of running once on the container directory. With 3+ repositories or
  substantive findings it proposes fanning out read-only per-repository audit agents and asks
  before editing.
- **Commit + push reminder:** after fixes are verified, the agent lists the affected repositories,
  says the changes are uncommitted, proposes per-repository commit messages (respecting each
  repo's CLAUDE.md rules) and reminds about pushing — but only commits or pushes when asked.

## License

Apache License 2.0 — see [LICENSE](LICENSE) and [NOTICE](NOTICE).
