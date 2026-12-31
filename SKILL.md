---
name: repo-structure-audit
description: Use when auditing, cleaning up, or reorganizing a repository's layout — stray build artifacts, scratch dirs or non-standard dated docs at the repo root, a docs/ tree without an index, an oversized CLAUDE.md/AGENTS.md, unmarked historical plan/spec/quarantine folders, broken relative links or stale backticked paths in docs, regenerated caches or zero-byte truncated files, mixed CRLF/LF line endings, numbered document-workspace folders missing from the README map, or tool/dir additions that would leak into a VSIX / Dify plugin package through missing .vscodeignore or .difyignore entries. Works for a single repository or a multi-repository workspace (audit each repository separately).
---

# Repository structure audit

Checks a repository's layout with a read-only script, then applies judgment-driven fixes. The
script finds mechanical problems; moving files is a decision to confirm with the user.

Works for code repositories and for document / research workspaces that use numbered top-level
folders (`01_论文定稿/`, `02_历史版本与旧稿/`, …), dated quarantine folders
(`_待清理_YYYYMMDD/`, `_archive_2026-12-31/`) and a root `README.md` / `CLAUDE.md` as the
directory map. The script never modifies files.

## 0. Identify the target first

Before running the check, look at the directory structure:

- **Single repository / document workspace:** the target has `.git/`, or is itself a numbered
  document workspace. Audit it directly with section 1.
- **Multi-repository workspace:** the working directory has no `.git/` and holds several child
  repositories (each child has `.git/`), optionally with other folders. **Audit each repository
  separately** — run the script once per repository root, never once on the container directory
  (git-backed checks such as git-ignored caches/scratch dirs and eol index state are wrong there,
  and paths are reported relative to the wrong root). First list the discovered repositories and
  the script summary for each; then handle findings per repository.
- **Agent fan-out:** when a workspace has multiple repositories (rule of thumb: 3+ repositories,
  or several with non-trivial findings), propose fanning out independent read-only audit
  sub-agents — one per repository plus one for the skill/tooling — and ask the user whether to
  fan out. Keep sub-agents read-only (audit, classify findings, propose exact fixes); apply edits
  yourself or after the user confirms. For one or two clean repositories, a direct pass is fine.
- Report results per repository (a table of WARN/INFO counts with one-line verdicts) rather than
  mixing them together.

## 1. Run the check

Run the bundled script from the target repository root (`<skill-dir>` is this skill's install
directory — a personal install lives at `~/.claude/skills/repo-structure-audit`; use
`.claude/skills/repo-structure-audit` only when the skill is deliberately committed to a repo):

```bash
node <skill-dir>/scripts/audit-repo.mjs
```

- Pass another workspace path as the first argument to audit it: `node audit-repo.mjs /path/to/workspace`.
- Add `--fail` to exit 1 when any `WARN` is reported (for CI).
- The script reads directories, markdown links, backticked path mentions and
  `.vscodeignore` / `.difyignore` files (at the repo root or inside a package directory).
  Tracked agent docs under hidden directories (`.claude/CLAUDE.md`, `.claude/AGENTS.md`,
  `.github/copilot-instructions.md`) are audited too, and count as project `CLAUDE.md` files
  for the `root-docs` registration check. Git-backed checks (`check-ignore`, eol info) work
  from any subdirectory of a git repository.
- It never modifies files. Move/delete decisions stay with the user.

## 2. Interpret the findings

| Check | WARN means | Typical fix |
| --- | --- | --- |
| `root-artifacts` | build output at repo root (`*.vsix`, `*.difypkg`, `*.tgz`, `*.zip`, `*.log`, …) | move to a git-ignored scratch dir (e.g. `tmp/archive/`) — move, do not delete, unless the user says to |
| `root-docs` | a non-conventional markdown doc at repo root that is **not** named in the root `README.md`/`CLAUDE.md`/`AGENTS.md` (`.claude/CLAUDE.md` and `.claude/AGENTS.md` count as project agent docs too) | move under `docs/` (dated research/plan records to `docs/research/`), update references and link from `docs/README.md`; conventional root docs (`README.md`, `CLAUDE.md`, `AGENTS.md`, `CONTRIBUTING.md`, `CHANGELOG.md`, `LICENSE.md`, `SUPPORT.md`, …) are allowed. A root rulebook such as `规范_命名与归档.md` that the root README or CLAUDE.md (including `.claude/CLAUDE.md`) names is reported as INFO and is intentional — do **not** move it |
| `numbered-dir-gap` | numbered top-level folders (`01_…`, `02_…`) skip a number | register the missing stage or renumber, then update README and the 规范 registry |
| `unregistered-dir` | a top-level folder is not mentioned in root `README.md` (only checked in numbered workspaces) | add it to the directory map, or move it into a registered/quarantine folder |
| `scratch-dir` | `tmp/`-style dir not git-ignored | add it to `.gitignore` (and to any package-exclusion list); in a non-git workspace, register it in README or move it |
| `docs-index` | `docs/` holds several markdown files (counted recursively, including top-level `docs/*.md` and subdirectories) but no case-insensitive `docs/README.md` / `docs/INDEX.md` | add an index: one line per subdirectory, linking its entry file and the top-level docs |
| `agent-doc-size` | any `CLAUDE.md`/`AGENTS.md` (root, `.claude/`, or a package subdirectory) over 800 lines | move long reference sections (detailed gotchas, measurement history) to `docs/agent-notes/*.md`, keep a one-line rule + link in place |
| `archive-note` | a `plans/`/`specs/`/`archive/` dir **or a dated quarantine dir** (`_待清理_YYYYMMDD/`, `_archive_*`, `_旧稿_*`, `archive-*`) holds files without a `README.md` | add `README.md`: historical only, what was moved and why (provenance: original path, size, hash/byte-equality evidence), restore commands, retention date, and the current sources of truth. A nested plan/archive dir is covered when an ancestor archive dir already has the README (e.g. `docs/archive/README.md` covers `docs/archive/superpowers/plans/`) |
| `cache-artifacts` | `__pycache__/` or `*.pyc` outside a quarantine/archive dir (git-ignored caches in a git repository are normal developer output and are skipped) | move it to a dated cleanup dir (or delete it — it is regenerable and allowed to be cleaned directly when the project rules say so); do not touch caches inside a quarantine dir that is waiting for its retention period |
| `empty-file` (INFO) | zero-byte document-like file (pdf/md/docx/zip/… or extensionless) outside tool profiles and quarantine dirs | verify no real copy depends on it (look for a sibling full-name PDF / checklist entry); if it is a truncated download residual, move it to a dated quarantine dir and log it |
| `broken-link` | relative markdown link target does not exist | fix the path; date-prefixed **or date-suffixed** files (`2026-12-30-topic.md`, `topic-2026-12-30.md`, `topic_2026-12-30.md`, `topic_20260819.md`, `20261020_report.md`) and vendored/evidence snapshot trees (`vendor/`, `third-party/`, `license-evidence/`, …) are skipped, and `build/` output dirs are skipped — if it is inside an old spec/plan, leave dated files alone rather than rewriting history |
| `inline-path` | a backticked project-relative path (`04_投稿与选刊/xxx.md`) in a current doc does not resolve from the repo root, the file's directory, or any package root (`package.json`, `manifest.yaml`, `pyproject.toml`, …) | fix the path; if the line is a historical move/rename note, make it read as history (原位置/原引用/现位置/已并入/现权威为/移入/改为/已迁至 …) or move the record into the archive README, which is skipped automatically. Dated snapshot files (`*_YYYYMMDD.md`, `YYYYMMDD_*.md`, … see `broken-link`) are skipped too. Code references (`file.py:324`, `file.py:41,47`, `file.py#L324`, `file.py#symbol()`, `file.py::symbol`, `file.py:symbol`) are validated by their file portion; paths under git-ignored dirs (caches, scratch dirs) are skipped as runtime artifacts; elided paths (`docs/a/.../x.md`) and placeholder templates (`…-YYYY-MM-DD.md`, `…-NNN-…`) are skipped; negated anti-examples (「不要写 `…`」), upstream/external-repository mentions (「移植」/原仓库, a backticked `owner/repo` not rooted at a local top-level folder, a capitalised `Owner/repo`, `github.com/` URLs, `gh api repos/...`) and historical wording (`matched`, `resolved to`, `previously`, `no longer exists`, `removed from`, `不在树里`, `不在本仓库`, `未入库`, `文件不存在`, `已并入`, `已迁至`, `原引用`, … — including a wrapped blockquote paragraph that carries the marker on another line) are skipped |
| `mixed-line-endings` | a markdown file contains both CRLF and bare LF | normalize to the line ending the project declares for that directory; the finding includes git index/worktree eol state (`i/mixed` means the committed blob itself is mixed — normalize and re-add); skip archived/historical snapshots (they are kept byte-for-byte), and do not mass-normalize authoritative manuscripts without asking |
| `packaging-exclusion` | a tool/scratch or developer-cache dir (`.claude/`, `tmp/`, `.pytest_cache/`, `.ruff_cache/`, `__pycache__/`, `.venv/`, `htmlcov/`, …) exists in a directory with `.vscodeignore` or `.difyignore` but that file does not exclude it (leading `/`, `**/`, trailing `/**` and `/*` forms are understood; last matching rule wins, so `!tmp/` re-includes `tmp/`; a file-level pattern such as `.claude/settings.local.json` does **not** exclude the whole `.claude/` directory) | add the pattern to the package's ignore file (`.vscodeignore` for a VSIX, `.difyignore` for a `.difypkg`) *and* to the packer's forbidden-path list |
| `large-markdown` (INFO) | markdown file over 1000 lines | consider splitting, but never split a file that must stay single (e.g. a bilingual Marketplace README); for `TODO.md`/`ROADMAP.md`, archive completed sections under `docs/archive/` and link them instead of deleting history |

## 3. Playbook for the common moves

1. **Survey references before moving.** Grep the whole repo for the path (`docs/promotion`,
   `ARCHITECTURE.md`, `04_投稿与选刊/…`, …) including tests, CI workflows, scripts and metadata
   files (for example `.bestpractices.json`). Update every hit in the same change.
2. **Use `git mv`** so history follows the file; update relative links inside moved files. In a
   non-git workspace (e.g. a synced document folder) use a plain move and record a restore
   command in the quarantine README.
3. **Promotional / marketing content** belongs in `docs/marketing/`, not mixed with contracts or
   specs.
4. **Historical plans and specs** get a `README.md` archive note pointing at the current sources of truth:
   the code, the rulebook (`CLAUDE.md`), the architecture overview (`ARCHITECTURE.md`), and
   `docs/contracts/`. If a plan/spec tree sits under a tool namespace (e.g. `docs/superpowers/`),
   put the README in the dated `plans/` and `specs/` dirs themselves.
5. **Splitting an oversized agent doc:** put the full text in `docs/agent-notes/<topic>.md` and
   keep a compact bullet per rule in `CLAUDE.md` plus one link to the notes file. Do not drop
   actionable rules to save space.
6. **Root research docs:** move dated research/decision records (e.g. `*_2026-12-08.md`) to
   `docs/research/` with `git mv`; if they link to each other, keeping them together preserves
   the relative links, but links back to root files (`TODO.md`, `CLAUDE.md`) and to
   `evaluation/` need one more `../..` level. Update backticked path mentions in `CLAUDE.md`,
   `TODO.md` and READMEs too, not just markdown links.
7. **Packaging exclusion lists are manual in extension repos.** A tool/skill directory such as
   `.claude/` must be excluded in `.vscodeignore` *and* in the packer's forbidden-path list (e.g.
   `<packer>/scripts/package-contents.mjs`) and covered by that list's test, or it ships in the VSIX.
   In a Dify plugin the equivalent file is `.difyignore` (check the packager's forbidden-directory
   list, e.g. `<plugin>/scripts/verify_package.py`). In a monorepo both files typically live inside their
   package subdirectory, not at the repo root, and must be checked there.
8. **Document / research workspaces (numbered folders, no git).**
   - The root `README.md` is the directory map: every top-level folder and every
     `_待清理_YYYYMMDD/` quarantine dir gets a row (what goes in / what does not), and the
     bulk-statistics table is recomputed after any move (file counts and sizes go stale fast).
   - Quarantine rule: move, never delete. Put removed items under
     `_待清理_<YYYYMMDD>/` with the original relative path in the folder name, write a
     `README.md` (provenance, byte-equality/hash evidence, restore PowerShell commands,
     earliest delete date), and register the row in the root README and the 规范 directory-change
     table.
   - Protect placeholders and evidence: `*.baiduyun.p.downloading` files, files under directories
     referenced by verification docs (`_pilot/ocr_tsv/`, `staging/` cited as download origin,
     `_edge_profile/` holding a login session) must not be moved or deleted.
   - Do not rename or move files whose paths are cited by existing docs; if a path must change,
     update every current mention and leave historical mentions clearly marked, or keep them in
     the archive README.
   - Preserve line endings when editing with scripts (`open(..., newline='')`, keep each file's
     existing CRLF/LF); never normalize snapshots in `02_历史版本与旧稿/` or other archives.
   - When a generated cache (e.g. `__pycache__/` after running a validation script) reappears,
     quarantine it into the current dated cleanup dir and add a row there instead of deleting,
     unless the project rules explicitly allow direct removal of regenerable caches.

## 4. Verify

- Re-run the script: warnings should drop to the ones the user accepted. Report every remaining
  WARN/INFO and why it was left (e.g. an authoritative manuscript with mixed line endings that
  needs the author's decision; a tool-managed hidden folder).
- Run the repo's doc-related checks and tests (link checks, packaging guards, release gate static
  check; in a paper workspace: `verify_final.py`, `_stats_three.py` if the project has them).
- Report what moved, what was left alone and why. If the change touches only docs and scripts,
  say whether the repo's release gate treats it as a version bump or not.
- **Remind the user about commit + push.** If any repository (including the skill itself) now has
  changes, list the affected repositories and say the changes are uncommitted; propose a commit
  grouping and message per repository (respecting each repo's `CLAUDE.md` rules on trailers,
  commit style and version bumps) and remind the user to push if they want the changes remote.
  Only commit or push when the user asks. When a push is rejected because the remote moved,
  fetch and rebase/merge the local commit before pushing; never force-push.
